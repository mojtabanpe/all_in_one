import { handleConnectCodeMessage, isConnectCodeMessage } from './lib/connect';

interface ExtensionTabsApi {
  create(props: { url?: string }): unknown;
  remove?(tabId: number): Promise<void> | void;
}

interface ExtensionActionApi {
  onClicked: {
    addListener(callback: () => void): void;
  };
}

interface MessageSender {
  tab?: { id?: number };
  url?: string;
}

interface ExtensionRuntimeApi {
  onMessage: {
    addListener(
      callback: (
        message: unknown,
        sender: MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean | Promise<unknown> | void,
    ): void;
  };
}

interface ExtensionGlobal {
  browser?: {
    action?: ExtensionActionApi;
    tabs?: ExtensionTabsApi;
    runtime?: ExtensionRuntimeApi;
  };
  chrome?: {
    action?: ExtensionActionApi;
    tabs?: ExtensionTabsApi;
    runtime?: ExtensionRuntimeApi;
  };
}

const ext = globalThis as unknown as ExtensionGlobal;
const api = ext.browser ?? ext.chrome;

api?.action?.onClicked.addListener(() => {
  api.tabs?.create({});
});

api?.runtime?.onMessage.addListener((message, sender, sendResponse) => {
  if (!isConnectCodeMessage(message)) return undefined;
  if (
    sender.url &&
    !sender.url.startsWith('https://poshtetgarm.ir/api/extension/connect')
  ) {
    return undefined;
  }

  const task = handleConnectCodeMessage(message).then((result) => {
    if (result.ok && typeof sender.tab?.id === 'number') {
      const tabId = sender.tab.id;
      setTimeout(() => {
        try {
          void api.tabs?.remove?.(tabId);
        } catch {
          // user can close the confirmation tab manually
        }
      }, 600);
    }
    return result;
  });

  // Firefox supports returning a Promise directly; Chrome requires `sendResponse` + `return true`.
  if (ext.browser?.runtime?.onMessage) {
    return task;
  }
  void task.then(sendResponse);
  return true;
});
