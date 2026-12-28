// The entry point for people who write a transport or a storage: a suite for each interface,
// and a store in memory. A suite gives the faults that it found, and an empty list when there
// are none, so it runs under any test runner.

export type { Issue } from './testkit/issue';
export { memoryStore } from './testkit/memory-store';
export { runStoreSuite } from './testkit/store-suite';
export type { StoreSuiteSetup } from './testkit/store-suite';
export { runTransportSuite } from './testkit/transport-suite';
export type {
  Mounted,
  MountSettings,
  TransportSuiteSetup,
} from './testkit/transport-suite';
