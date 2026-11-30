export type Provider = {
  id: string;
  name: string;
  kind: string;
  binary: string;
  model: string;
  baseURL: string;
  keyEnv: string;
  ready: boolean;
  hasKey?: boolean;
};
