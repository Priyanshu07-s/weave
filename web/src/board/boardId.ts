import { customAlphabet } from 'nanoid';

export const BOARD_ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const BOARD_ID_LENGTH = 16;

/**
 * Generates readable, URL-safe 16-character lowercase alphanumeric board IDs.
 */
export const generateBoardId = customAlphabet(BOARD_ID_ALPHABET, BOARD_ID_LENGTH);
