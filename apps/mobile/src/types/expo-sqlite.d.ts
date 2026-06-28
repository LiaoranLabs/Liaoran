declare module "expo-sqlite" {
  export type SQLiteDatabase = {
    execAsync(sql: string): Promise<void>;
    runAsync(sql: string, params?: unknown[]): Promise<unknown>;
    getAllAsync<T extends Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<T[]>;
    withTransactionAsync<T>(run: () => Promise<T>): Promise<T>;
    closeAsync?: () => Promise<void>;
  };

  export function openDatabaseAsync(name: string): Promise<SQLiteDatabase>;
}
