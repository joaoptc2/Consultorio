import { afterAll, beforeEach } from 'vitest';
import { closeTestResources, resetTestState } from './helpers.js';

// Every test starts from empty tables and clean fakes (create fixtures inside the test or in beforeEach).
beforeEach(async () => {
  await resetTestState();
});

afterAll(async () => {
  await closeTestResources();
});
