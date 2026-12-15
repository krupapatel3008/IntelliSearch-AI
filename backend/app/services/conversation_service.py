import logging
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models.conversation import Conversation
from app.models.message import Message
from app.schemas.conversation import (
    ConversationCreate,
    ConversationSummary,
    ConversationUpdate,
)
from app.schemas.message import MessageCreate

logger = logging.getLogger(__name__)

TITLE_MAX_LENGTH = 48
DEFAULT_TITLE = "New chat"


class ConversationNotFoundError(Exception):
    def __init__(self, conversation_id: str) -> None:
        self.conversation_id = conversation_id
        super().__init__(f"Conversation {conversation_id} not found")


class NothingToRegenerateError(Exception):
    def __init__(self) -> None:
        super().__init__("No user message to regenerate from")


def derive_title(content: str) -> str:
    single_line = " ".join(content.split())
    if len(single_line) <= TITLE_MAX_LENGTH:
        return single_line
    return single_line[:TITLE_MAX_LENGTH].rstrip() + "…"


def to_summary(
    conversation: Conversation, message_count: int
) -> ConversationSummary:
    return ConversationSummary(
        id=conversation.id,
        title=conversation.title,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        message_count=message_count,
    )


def list_conversations(
    db: Session, user_id: int
) -> list[tuple[Conversation, int]]:
    stmt = (
        select(Conversation, func.count(Message.id))
        .outerjoin(Message, Message.conversation_id == Conversation.id)
        .where(Conversation.user_id == user_id)
        .group_by(Conversation.id)
        .order_by(Conversation.updated_at.desc())
    )
    return [
        (conversation, int(message_count))
        for conversation, message_count in db.execute(stmt)
    ]


def get_conversation(db: Session, user_id: int, conversation_id: str) -> Conversation:
    stmt = (
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.user_id == user_id,
        )
        .options(selectinload(Conversation.messages))
    )
    conversation = db.scalar(stmt)
    if conversation is None:
        raise ConversationNotFoundError(conversation_id)
    return conversation


def create_conversation(
    db: Session, user_id: int, payload: ConversationCreate
) -> Conversation:
    title = payload.title.strip() if payload.title else ""
    conversation = Conversation(user_id=user_id, title=title or DEFAULT_TITLE)
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    logger.info("Created conversation %s", conversation.id)
    return conversation


def update_conversation(
    db: Session, user_id: int, conversation_id: str, payload: ConversationUpdate
) -> Conversation:
    conversation = get_conversation(db, user_id, conversation_id)
    conversation.title = payload.title
    db.commit()
    db.refresh(conversation)
    return conversation


def delete_conversation(db: Session, user_id: int, conversation_id: str) -> None:
    conversation = get_conversation(db, user_id, conversation_id)
    db.delete(conversation)
    db.commit()
    logger.info("Deleted conversation %s", conversation_id)


def add_user_message(
    db: Session, user_id: int, conversation_id: str, payload: MessageCreate
) -> Message:
    conversation = get_conversation(db, user_id, conversation_id)
    now = datetime.now(timezone.utc)
    message = Message(
        conversation_id=conversation.id,
        role="user",
        content=payload.content,
        created_at=now,
    )
    if not conversation.messages:
        conversation.title = derive_title(message.content)
    conversation.updated_at = now
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def add_assistant_message(
    db: Session,
    user_id: int,
    conversation_id: str,
    content: str,
    *,
    citations: list[dict] | None = None,
) -> Message:
    conversation = get_conversation(db, user_id, conversation_id)
    now = datetime.now(timezone.utc)
    message = Message(
        conversation_id=conversation.id,
        role="assistant",
        content=content,
        citations=citations,
        created_at=now,
    )
    conversation.updated_at = now
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def replace_assistant_message(
    db: Session,
    user_id: int,
    conversation_id: str,
    old_message_id: str,
    content: str,
    *,
    citations: list[dict] | None = None,
) -> Message:
    conversation = get_conversation(db, user_id, conversation_id)
    old_message = db.get(Message, old_message_id)
    if old_message is not None and old_message.conversation_id == conversation.id:
        db.delete(old_message)
    now = datetime.now(timezone.utc)
    message = Message(
        conversation_id=conversation.id,
        role="assistant",
        content=content,
        citations=citations,
        created_at=now,
    )
    conversation.updated_at = now
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def prepare_regeneration(
    db: Session, user_id: int, conversation_id: str
) -> tuple[Conversation, list[Message], str | None]:
    conversation = get_conversation(db, user_id, conversation_id)
    history = list(conversation.messages)
    old_assistant_id: str | None = None
    if history and history[-1].role == "assistant":
        old_assistant_id = history[-1].id
        history = history[:-1]
    if not history or history[-1].role != "user":
        raise NothingToRegenerateError()
    return conversation, history, old_assistant_id
