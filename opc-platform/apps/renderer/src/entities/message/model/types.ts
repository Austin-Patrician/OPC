/** Domain contracts live in @opc/shared so main and renderer cannot drift. */
export type {
  Deliverable,
  DeliverableMeta,
  Message,
  MessageInlineQuote,
  MessageKind,
  MessageReaction,
  MessageReactionActor,
} from '@opc/shared/domain';
