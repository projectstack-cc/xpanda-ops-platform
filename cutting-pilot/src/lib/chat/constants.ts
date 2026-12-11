// src/lib/chat/constants.ts — chat-01
export const CHAT_BODY_MAX = 500;            // characters, after trim
export const CHAT_RETENTION_DAYS = 90;
export const CHAT_FLAGGED_RETENTION_DAYS = 365;
export const CHAT_LANGS = ["en", "es", "ht", "any"] as const;
export const CHAT_BLOCKED_MESSAGE = "Message not sent — reword it.";   // EN; chat-03 adds ES/HT copies
