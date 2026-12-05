// Argument validators for the agent's journal writes. They live in schema.ts (staged saves store them on
// proposals, backend.md §7.18); re-exported here for the function files.
export {
  vEntryInput,
  logTradeArgs,
  addNoteArgs,
  recordStayedOutArgs,
  updateNoteArgs,
  vCorrectionInput,
  correctExecutionArgs,
  resolveQuestionArgs,
  saveWhyAnswerArgs,
  vSaveAction,
  tagTradesArgs,
  vWorkbookSpecInput,
} from "./schema";
