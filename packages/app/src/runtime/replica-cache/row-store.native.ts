import { openDatabaseAsync, openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";
import type { ReplicaRowStore } from "./row-store";
import { REPLICA_ROW_STORE_SCHEMA_VERSION } from "./row-store-schema";
import {
  createSqliteReplicaRowStore,
  type ReplicaSqliteConnection,
  type ReplicaSqliteDriver,
  type SqliteValue,
} from "./row-store-sqlite";

export type {
  ReplicaHostIndex,
  ReplicaRow,
  ReplicaRowChanges,
  ReplicaRowKey,
  ReplicaRowKind,
  ReplicaRowSize,
  ReplicaRowStore,
} from "./row-store";
export { REPLICA_ROW_STORE_SCHEMA_VERSION, REPLICA_SINGLETON_ROW_ID } from "./row-store-schema";

const DATABASE_NAME = "paseo-replica-row-store.db";

function bind(params: readonly SqliteValue[]): SqliteValue[] {
  return [...params];
}

function createTransactionConnection(database: SQLiteDatabase): ReplicaSqliteConnection {
  return {
    exec: (sql) => database.execAsync(sql),
    run: async (sql, params = []) => {
      await database.runAsync(sql, bind(params));
    },
    all: (sql, params = []) => database.getAllAsync(sql, bind(params)),
    transaction: (operation) =>
      database.withExclusiveTransactionAsync(async (transaction) => {
        await operation(createTransactionConnection(transaction));
      }),
  };
}

const expoSqliteDriver: ReplicaSqliteDriver = {
  async open() {
    // Open the read handle synchronously over JSI so cold-start schema checks and point reads
    // (readWorkspace/readAgent/readTimeline) avoid multiple async bridge round-trips while
    // React is mounting.
    const readDb = openDatabaseSync(DATABASE_NAME);
    // WAL allows concurrent reads without blocking on journal fsyncs and speeds up batch commits.
    readDb.execSync(
      "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
    );

    // Separate async connection for writes so WAL readers stay lock-free and batch commits run
    // off the JS thread. Opened lazily on the first write so cold-start reads pay no open cost.
    let writeDbPromise: Promise<SQLiteDatabase> | null = null;
    const getWriteDb = (): Promise<SQLiteDatabase> => {
      writeDbPromise ??= openDatabaseAsync(DATABASE_NAME, { useNewConnection: true }).then(
        async (db) => {
          await db.execAsync("PRAGMA busy_timeout = 5000;");
          return db;
        },
      );
      return writeDbPromise;
    };

    return {
      exec: async (sql) => {
        readDb.execSync(sql);
      },
      run: async (sql, params = []) => {
        const writeDb = await getWriteDb();
        await writeDb.runAsync(sql, bind(params));
      },
      all: async <Row>(sql: string, params: readonly SqliteValue[] = []): Promise<Row[]> =>
        readDb.getAllSync<Row>(sql, bind(params)),
      transaction: async (operation) => {
        const writeDb = await getWriteDb();
        await writeDb.withExclusiveTransactionAsync(async (transaction) => {
          await operation(createTransactionConnection(transaction));
        });
      },
    };
  },
};

export function createReplicaRowStore(): ReplicaRowStore {
  return createSqliteReplicaRowStore(expoSqliteDriver, REPLICA_ROW_STORE_SCHEMA_VERSION);
}
