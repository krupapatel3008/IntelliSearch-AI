from fastapi import APIRouter, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.conversation import (
    ConversationCreate,
    ConversationRead,
    ConversationSummary,
    ConversationUpdate,
)
from app.schemas.message import MessageCreate, MessageRead
from app.services import conversation_service

router = APIRouter(prefix="/conversations", tags=["conversations"])


@router.get("", response_model=list[ConversationSummary])
def list_conversations(
    db: DbSession, user: CurrentUser
) -> list[ConversationSummary]:
    conversations = conversation_service.list_conversations(db, user.id)
    return [
        conversation_service.to_summary(conversation, message_count)
        for conversation, message_count in conversations
    ]


@router.post(
    "",
    response_model=ConversationRead,
    status_code=status.HTTP_201_CREATED,
)
def create_conversation(
    payload: ConversationCreate, db: DbSession, user: CurrentUser
) -> ConversationRead:
    conversation = conversation_service.create_conversation(db, user.id, payload)
    return ConversationRead.model_validate(conversation)


@router.get("/{conversation_id}", response_model=ConversationRead)
def get_conversation(
    conversation_id: str, db: DbSession, user: CurrentUser
) -> ConversationRead:
    conversation = conversation_service.get_conversation(
        db, user.id, conversation_id
    )
    return ConversationRead.model_validate(conversation)


@router.patch("/{conversation_id}", response_model=ConversationRead)
def update_conversation(
    conversation_id: str,
    payload: ConversationUpdate,
    db: DbSession,
    user: CurrentUser,
) -> ConversationRead:
    conversation = conversation_service.update_conversation(
        db, user.id, conversation_id, payload
    )
    return ConversationRead.model_validate(conversation)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(
    conversation_id: str, db: DbSession, user: CurrentUser
) -> Response:
    conversation_service.delete_conversation(db, user.id, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{conversation_id}/messages",
    response_model=MessageRead,
    status_code=status.HTTP_201_CREATED,
)
def create_message(
    conversation_id: str,
    payload: MessageCreate,
    db: DbSession,
    user: CurrentUser,
) -> MessageRead:
    message = conversation_service.add_user_message(
        db, user.id, conversation_id, payload
    )
    return MessageRead.model_validate(message)
