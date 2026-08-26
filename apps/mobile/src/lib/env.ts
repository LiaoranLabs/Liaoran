import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { cloudUrl?: string };




export const CLOUD_URL: string = extra.cloudUrl ?? "http://localhost:8787";
