/**
 * Side-effect-free public exports for Weave server.
 * Importing this file does not read env vars, load dotenv, or start listening.
 */

export {
  startServer,
  BOARD_ID_REGEX,
  validateBoardId,
  isValidBoardId,
  parseAllowedOrigins,
  isOriginAllowed,
  checkRequestOrigin,
  type BoardStorage,
  type ServerLogger,
  type StartServerOptions,
  type ServerHandle,
} from "./server.js";
