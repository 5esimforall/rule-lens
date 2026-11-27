declare class FoundryApplicationV2 {
  static DEFAULT_OPTIONS: Record<string, any>;
  element: HTMLElement | null;
  options: Record<string, any>;
  rendered: boolean;
  id: string;
  constructor(options?: Record<string, any>);
  render(options?: Record<string, any>): Promise<this>;
  close(options?: Record<string, any>): Promise<this>;
  _initializeApplicationOptions(options: Record<string, any>): Record<string, any>;
  _renderHTML(context: Record<string, any>, options: Record<string, any>): Promise<any> | any;
  _replaceHTML(result: any, content: HTMLElement, options: Record<string, any>): void;
  _onRender(context: Record<string, any>, options: Record<string, any>): Promise<void> | void;
  _onClose(options: Record<string, any>): void;
  _onPosition(position: Record<string, any>): void;
}

declare var foundry: {
  applications: {
    api: {
      ApplicationV2: typeof FoundryApplicationV2;
      DialogV2?: any;
    };
  };
  utils: {
    getProperty(obj: any, path: string): any;
    hasProperty?(obj: any, path: string): boolean;
    fromUuid?(uuid: string, options?: Record<string, any>): Promise<any>;
    fromUuidSync?(uuid: string, options?: Record<string, any>): any;
    saveDataToFile?(data: string, type: string, filename: string): void;
  };
};

declare function fromUuid(uuid: string, options?: Record<string, any>): Promise<any>;
declare function fromUuidSync(uuid: string, options?: Record<string, any>): any;

declare var Hooks: {
  on(hook: string, fn: (...args: any[]) => any): number;
  once(hook: string, fn: (...args: any[]) => any): number;
  off(hook: string, id: number | ((...args: any[]) => any)): void;
  callAll(hook: string, ...args: any[]): boolean;
};

declare var CONFIG: {
  ActiveEffect?: { legacyTransferral?: boolean };
  Canvas?: {
    detectionModes?: Record<string, any>;
    polygonBackends?: Record<string, any>;
  };
  specialStatusEffects?: Record<string, string>;
  [key: string]: any;
};

declare var CONST: {
  ACTIVE_EFFECT_MODES: Record<string, number>;
  DOCUMENT_OWNERSHIP_LEVELS: Record<string, number>;
  USER_ROLES?: Record<string, number>;
  TOKEN_DISPOSITIONS?: Record<string, number>;
  WALL_DOOR_TYPES?: Record<string, number>;
  REGION_VISIBILITY?: Record<string, number>;
  [key: string]: any;
};

declare var game: {
  version?: string;
  user?: any;
  users?: any;
  system?: { id?: string; [key: string]: any };
  world?: { id?: string; [key: string]: any };
  modules?: {
    get(id: string): any;
  };
  packs?: {
    get(id: string): any;
  };
  messages?: {
    get(id: string): any;
  };
  actors?: {
    get(id: string): any;
  };
  items?: {
    get(id: string): any;
  };
  journal?: {
    get(id: string): any;
  };
  time?: {
    worldTime?: number;
  };
  combat?: any;
  i18n: {
    lang?: string;
    localize(key: string): string;
    format(key: string, data?: Record<string, unknown>): string;
  };
  settings?: {
    register(namespace: string, key: string, data: Record<string, any>): void;
    registerMenu(namespace: string, key: string, data: Record<string, any>): void;
    get(namespace: string, key: string): any;
    set(namespace: string, key: string, value: any): Promise<any>;
  };
  keybindings?: {
    register(namespace: string, key: string, data: Record<string, any>): void;
  };
  [key: string]: any;
};

declare var canvas: {
  ready?: boolean;
  scene?: any;
  dimensions?: any;
  visibility?: any;
  effects?: any;
  tokens?: any;
  tiles?: any;
  drawings?: any;
  templates?: any;
  notes?: any;
  walls?: any;
  regions?: any;
  controls?: any;
  [key: string]: any;
};

declare var ui: {
  notifications?: {
    info?(msg: string): void;
    warn?(msg: string): void;
    error?(msg: string): void;
  };
  [key: string]: any;
};
