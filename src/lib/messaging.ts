import type { ExtensionMessage, MessageResponse } from '../types/messages';

export function sendMessage<T = MessageResponse>(
  message: ExtensionMessage,
): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response as T);
    });
  });
}
