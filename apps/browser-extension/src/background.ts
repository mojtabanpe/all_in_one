interface ExtensionTabsApi {
  create(props: { url?: string }): unknown;
}

interface ExtensionActionApi {
  onClicked: {
    addListener(callback: () => void): void;
  };
}

interface ExtensionGlobal {
  browser?: {
    action?: ExtensionActionApi;
    tabs?: ExtensionTabsApi;
  };
  chrome?: {
    action?: ExtensionActionApi;
    tabs?: ExtensionTabsApi;
  };
}

const ext = globalThis as unknown as ExtensionGlobal;
const api = ext.browser ?? ext.chrome;

api?.action?.onClicked.addListener(() => {
  api.tabs?.create({});
});
