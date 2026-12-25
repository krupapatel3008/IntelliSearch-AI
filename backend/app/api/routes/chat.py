import json
import logging
import re
from collections.abc import AsyncIterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import sessionmaker

from app.api.deps import (
    CurrentUser,
    DbSession,
    EmbedderDep,
    SessionFactoryDep,
    VectorStoreDep,
)
from app.core.config import get_settings
from app.models.message import Message
from app.schemas.chat import ChatRequest, RegenerateRequest
from app.schemas.message import MessageRead
from app.services import conversation_service, rag_service, web_search
from app.services import graph_rag_service
from app.services.llm import prompts
from app.services.llm import service as llm_service
from app.services.llm.base import LLMClient, LLMMessage, LLMProviderError
from app.services.llm.prompts import INSUFFICIENT_INFO_ANSWER, NO_WEB_RESULTS_ANSWER

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/conversations", tags=["chat"])

STREAM_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
_CITATION_MARKER_RE = re.compile(r"\d+(?:\s*,\s*\d+)*")


class _CitationMarkerFilter:
    def __init__(self, allowed_ids: set[int]) -> None:
        self.allowed_ids = allowed_ids
        self.buffer = ""

    def feed(self, delta: str) -> str:
        self.buffer += delta
        output: list[str] = []
        while self.buffer:
            start = self.buffer.find("[")
            if start < 0:
                output.append(self.buffer)
                self.buffer = ""
                break
            if start:
                output.append(self.buffer[:start])
                self.buffer = self.buffer[start:]
                continue

            end = self.buffer.find("]", 1)
            if end < 0:
                if len(self.buffer) > 40:
                    output.append("[")
                    self.buffer = self.buffer[1:]
                    continue
                break

            marker = self.buffer[1:end]
            if _CITATION_MARKER_RE.fullmatch(marker):
                marker_ids = {
                    int(part.strip()) for part in marker.split(",")
                }
                if marker_ids and marker_ids <= self.allowed_ids:
                    output.append(self.buffer[: end + 1])
            else:
                output.append(self.buffer[: end + 1])
            self.buffer = self.buffer[end + 1 :]
        return "".join(output)

    def finish(self) -> str:
        remaining = self.buffer
        self.buffer = ""
        if re.fullmatch(r"\[\s*\d+(?:\s*,\s*\d*)*\s*", remaining):
            return ""
        return remaining


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _serialize_message(message: Message) -> dict:
    return MessageRead.model_validate(message).model_dump(mode="json")


def _run_web_search(
    query: str, settings, *, max_results: int | None = None
) -> tuple[str, list[dict] | None]:
    resolved_search = web_search.resolve_search_provider(settings)
    results = resolved_search.client.search(
        query,
        max_results=max(1, min(max_results or settings.web_search_max_results, 10)),
    )
    if not results:
        return "", None
    context, included = web_search.build_web_context(
        results, max_chars=settings.web_max_context_chars
    )
    if not included:
        return "", None
    return context, web_search.build_web_citations(included)


def _retrieve_document_chunks(
    *,
    db,
    user_id: int,
    query: str,
    top_k: int,
    embedder,
    vector_store,
    document_ids: list[str] | None,
    settings,
) -> list[rag_service.RetrievedChunk]:
    vector_chunks = rag_service.retrieve_chunks(
        db,
        user_id,
        query,
        top_k=top_k,
        embedder=embedder,
        vector_store=vector_store,
        document_ids=document_ids,
    )
    if not settings.graph_rag_enabled:
        return vector_chunks
    try:
        graph_chunks = graph_rag_service.retrieve_graph_chunks(
            db,
            user_id=user_id,
            query=query,
            vector_chunks=vector_chunks,
            vector_store=vector_store,
            document_ids=document_ids,
        )
    except graph_rag_service.GraphRAGError as exc:
        logger.warning(
            "Graph evidence retrieval unavailable for user %s; "
            "continuing with vector RAG: %s",
            user_id,
            exc,
        )
        return vector_chunks
    return rag_service.merge_retrieved_chunks(vector_chunks, graph_chunks)


async def _stream_answer(
    *,
    conversation_id: str,
    user_id: int,
    client: LLMClient,
    model: str,
    llm_messages: list[LLMMessage],
    session_factory: sessionmaker,
    user_message_event: dict | None,
    replace_message_id: str | None,
    citations: list[dict] | None = None,
    validate_citations: bool = False,
) -> AsyncIterator[str]:
    chunks: list[str] = []
    citation_filter = (
        _CitationMarkerFilter(
            {
                int(citation["id"])
                for citation in citations or []
                if isinstance(citation.get("id"), int)
            }
        )
        if validate_citations
        else None
    )
    try:
        if user_message_event is not None:
            yield _sse_event("user_message", user_message_event)
        await client.ensure_ready(model)
        async for delta in client.stream_chat(llm_messages, model=model):
            if not delta:
                continue
            filtered_delta = (
                citation_filter.feed(delta) if citation_filter else delta
            )
            if filtered_delta:
                chunks.append(filtered_delta)
                yield _sse_event("token", {"delta": filtered_delta})
    except LLMProviderError as exc:
        logger.warning("LLM provider error in conversation %s: %s", conversation_id, exc)
        yield _sse_event("error", {"detail": str(exc)})
        return
    except Exception:
        logger.exception(
            "Unexpected error while streaming for conversation %s", conversation_id
        )
        yield _sse_event(
            "error",
            {"detail": "The AI provider failed unexpectedly. Please try again."},
        )
        return

    if citation_filter is not None:
        tail = citation_filter.finish()
        if tail:
            chunks.append(tail)
            yield _sse_event("token", {"delta": tail})

    content = "".join(chunks).strip()
    if not content:
        yield _sse_event(
            "error",
            {"detail": "The AI provider returned an empty response. Please try again."},
        )
        return

    try:
        with session_factory() as session:
            if replace_message_id is not None:
                saved = conversation_service.replace_assistant_message(
                    session,
                    user_id,
                    conversation_id,
                    replace_message_id,
                    content,
                    citations=citations,
                )
            else:
                saved = conversation_service.add_assistant_message(
                    session,
                    user_id,
                    conversation_id,
                    content,
                    citations=citations,
                )
    except conversation_service.ConversationNotFoundError:
        logger.info("Conversation %s was deleted while streaming", conversation_id)
        return
    except Exception:
        logger.exception(
            "Failed to save assistant message for conversation %s", conversation_id
        )
        yield _sse_event(
            "error",
            {
                "detail": "The answer was generated but could not be saved. Please try again."
            },
        )
        return

    yield _sse_event("done", {"message": _serialize_message(saved)})


async def _stream_static_answer(
    *,
    conversation_id: str,
    user_id: int,
    answer: str,
    session_factory: sessionmaker,
    user_message_event: dict | None,
    replace_message_id: str | None,
) -> AsyncIterator[str]:
    if user_message_event is not None:
        yield _sse_event("user_message", user_message_event)
    yield _sse_event("token", {"delta": answer})

    try:
        with session_factory() as session:
            if replace_message_id is not None:
                saved = conversation_service.replace_assistant_message(
                    session,
                    user_id,
                    conversation_id,
                    replace_message_id,
                    answer,
                    citations=None,
                )
            else:
                saved = conversation_service.add_assistant_message(
                    session,
                    user_id,
                    conversation_id,
                    answer,
                    citations=None,
                )
    except conversation_service.ConversationNotFoundError:
        logger.info("Conversation %s was deleted while answering", conversation_id)
        return
    except Exception:
        logger.exception(
            "Failed to save assistant message for conversation %s", conversation_id
        )
        yield _sse_event(
            "error",
            {
                "detail": "The answer was generated but could not be saved. Please try again."
            },
        )
        return

    yield _sse_event("done", {"message": _serialize_message(saved)})


@router.post("/{conversation_id}/chat")
def stream_chat(
    conversation_id: str,
    payload: ChatRequest,
    db: DbSession,
    user: CurrentUser,
    session_factory: SessionFactoryDep,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
) -> StreamingResponse:
    settings = get_settings()
    conversation_service.get_conversation(db, user.id, conversation_id)

    context = ""
    citations: list[dict] | None = None
    if payload.mode == "documents":
        rag_chunks = _retrieve_document_chunks(
            db=db,
            user_id=user.id,
            query=payload.content,
            top_k=payload.top_k or settings.rag_top_k,
            embedder=embedder,
            vector_store=vector_store,
            document_ids=payload.document_ids,
            settings=settings,
        )
        if rag_chunks:
            context, included = rag_service.build_context(
                rag_chunks, max_chars=settings.rag_max_context_chars
            )
            if included:
                citations = rag_service.build_citations(included)

        if not rag_chunks or citations is None:
            user_message = conversation_service.add_user_message(
                db, user.id, conversation_id, payload
            )
            conversation = conversation_service.get_conversation(
                db, user.id, conversation_id
            )
            stream = _stream_static_answer(
                conversation_id=conversation_id,
                user_id=user.id,
                answer=INSUFFICIENT_INFO_ANSWER,
                session_factory=session_factory,
                user_message_event={
                    "message": _serialize_message(user_message),
                    "conversation": {
                        "id": conversation.id,
                        "title": conversation.title,
                    },
                },
                replace_message_id=None,
            )
            return StreamingResponse(
                stream, media_type="text/event-stream", headers=STREAM_HEADERS
            )
    elif payload.mode == "web":
        context, citations = _run_web_search(payload.content, settings)
        if citations is None:
            user_message = conversation_service.add_user_message(
                db, user.id, conversation_id, payload
            )
            conversation = conversation_service.get_conversation(
                db, user.id, conversation_id
            )
            stream = _stream_static_answer(
                conversation_id=conversation_id,
                user_id=user.id,
                answer=NO_WEB_RESULTS_ANSWER,
                session_factory=session_factory,
                user_message_event={
                    "message": _serialize_message(user_message),
                    "conversation": {
                        "id": conversation.id,
                        "title": conversation.title,
                    },
                },
                replace_message_id=None,
            )
            return StreamingResponse(
                stream, media_type="text/event-stream", headers=STREAM_HEADERS
            )

    resolved = llm_service.resolve_llm(payload.provider, payload.model)
    user_message = conversation_service.add_user_message(
        db, user.id, conversation_id, payload
    )
    conversation = conversation_service.get_conversation(db, user.id, conversation_id)
    if payload.mode == "documents":
        llm_messages = prompts.build_rag_messages(
            conversation.messages,
            context=context,
            max_history=settings.llm_max_history_messages,
        )
    elif payload.mode == "web":
        llm_messages = prompts.build_web_messages(
            conversation.messages,
            context=context,
            max_history=settings.llm_max_history_messages,
        )
    else:
        llm_messages = prompts.build_chat_messages(
            conversation.messages,
            max_history=settings.llm_max_history_messages,
        )
    stream = _stream_answer(
        conversation_id=conversation_id,
        user_id=user.id,
        client=resolved.client,
        model=resolved.model,
        llm_messages=llm_messages,
        session_factory=session_factory,
        user_message_event={
            "message": _serialize_message(user_message),
            "conversation": {
                "id": conversation.id,
                "title": conversation.title,
            },
        },
        replace_message_id=None,
        citations=citations,
        validate_citations=payload.mode == "documents",
    )
    return StreamingResponse(
        stream, media_type="text/event-stream", headers=STREAM_HEADERS
    )


@router.post("/{conversation_id}/regenerate")
def regenerate_chat(
    conversation_id: str,
    payload: RegenerateRequest,
    db: DbSession,
    user: CurrentUser,
    session_factory: SessionFactoryDep,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
) -> StreamingResponse:
    settings = get_settings()
    conversation_service.get_conversation(db, user.id, conversation_id)
    _, history, old_assistant_id = conversation_service.prepare_regeneration(
        db, user.id, conversation_id
    )

    context = ""
    citations: list[dict] | None = None
    if payload.mode == "documents":
        rag_chunks = _retrieve_document_chunks(
            db=db,
            user_id=user.id,
            query=history[-1].content,
            top_k=payload.top_k or settings.rag_top_k,
            embedder=embedder,
            vector_store=vector_store,
            document_ids=payload.document_ids,
            settings=settings,
        )
        if rag_chunks:
            context, included = rag_service.build_context(
                rag_chunks, max_chars=settings.rag_max_context_chars
            )
            if included:
                citations = rag_service.build_citations(included)

        if not rag_chunks or citations is None:
            stream = _stream_static_answer(
                conversation_id=conversation_id,
                user_id=user.id,
                answer=INSUFFICIENT_INFO_ANSWER,
                session_factory=session_factory,
                user_message_event=None,
                replace_message_id=old_assistant_id,
            )
            return StreamingResponse(
                stream, media_type="text/event-stream", headers=STREAM_HEADERS
            )
    elif payload.mode == "web":
        context, citations = _run_web_search(history[-1].content, settings)
        if citations is None:
            stream = _stream_static_answer(
                conversation_id=conversation_id,
                user_id=user.id,
                answer=NO_WEB_RESULTS_ANSWER,
                session_factory=session_factory,
                user_message_event=None,
                replace_message_id=old_assistant_id,
            )
            return StreamingResponse(
                stream, media_type="text/event-stream", headers=STREAM_HEADERS
            )

    resolved = llm_service.resolve_llm(payload.provider, payload.model)
    if payload.mode == "documents":
        llm_messages = prompts.build_rag_messages(
            history,
            context=context,
            max_history=settings.llm_max_history_messages,
        )
    elif payload.mode == "web":
        llm_messages = prompts.build_web_messages(
            history,
            context=context,
            max_history=settings.llm_max_history_messages,
        )
    else:
        llm_messages = prompts.build_chat_messages(
            history,
            max_history=settings.llm_max_history_messages,
        )
    stream = _stream_answer(
        conversation_id=conversation_id,
        user_id=user.id,
        client=resolved.client,
        model=resolved.model,
        llm_messages=llm_messages,
        session_factory=session_factory,
        user_message_event=None,
        replace_message_id=old_assistant_id,
        citations=citations,
        validate_citations=payload.mode == "documents",
    )
    return StreamingResponse(
        stream, media_type="text/event-stream", headers=STREAM_HEADERS
    )
