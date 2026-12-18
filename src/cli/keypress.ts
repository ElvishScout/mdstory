import readline from "node:readline";

/**
 * How long the keypress decoder waits after a lone ESC byte for the rest of
 * an escape sequence (arrow keys, function keys). Node defaults to 500ms,
 * which delays every bare Escape press by half a second.
 */
const ESCAPE_CODE_TIMEOUT = 50;

/**
 * Start emitting `keypress` events on `stream` with a short escape-sequence
 * timeout.
 *
 * Only the first call takes effect — the decoder belongs to the stream, so
 * every later caller, inquirer's own readline interface included, reuses it.
 */
export function attachKeypressDecoder(stream: NodeJS.ReadableStream): void {
  // The runtime only reads `escapeCodeTimeout`; the typings ask for a full Interface.
  readline.emitKeypressEvents(stream, { escapeCodeTimeout: ESCAPE_CODE_TIMEOUT } as unknown as readline.Interface);
}
