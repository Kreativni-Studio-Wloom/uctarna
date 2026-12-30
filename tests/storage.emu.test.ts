import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { ref, getBytes, uploadBytes } from 'firebase/storage';

it.skipIf(!process.env.FIREBASE_STORAGE_EMULATOR_HOST)('sandbox neumožní obejít práva přes Storage', async () => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-uctarna-storage',
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
  try {
    const path = 'reports/owner/store/report.pdf';
    await env.withSecurityRulesDisabled(async context => {
      await uploadBytes(ref(context.storage(), path), new Uint8Array([1]));
    });
    for (const context of [env.authenticatedContext('owner'), env.authenticatedContext('staff'), env.unauthenticatedContext()]) {
      const storage = context.storage();
      const error = await assertFails(getBytes(ref(storage, path)));
      expect(error.code).toBe('storage/unauthorized');
      await assertFails(uploadBytes(ref(storage, 'users/owner/stores/store/private'), new Uint8Array([1])));
    }
  } finally { await env.cleanup(); }
}, 30000);
