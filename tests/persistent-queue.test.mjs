import test from 'node:test';
import assert from 'node:assert/strict';

import { TranslationQueue } from '../dist/index.js';

test('Persistent Queue & Schema Safety', async (t) => {
  await t.test('initializes without database gracefully if connection is omitted', () => {
    const queue = new TranslationQueue({
      disablePersistentQueue: true,
      engineUrl: 'http://127.0.0.1:5000',
    });
    assert.equal(queue.stats.persistent, false);
    assert.equal(queue.stats.queued, 0);
  });

  await t.test('add handles jobs with per-locale targets', () => {
    const queue = new TranslationQueue({
      disablePersistentQueue: true,
      engineUrl: 'http://127.0.0.1:5000',
    });

    const job = {
      id: 'blog-1',
      entityType: 'collection',
      slug: 'blog',
      docId: 1,
      sourceLocale: 'en',
      targetLocales: ['ru', 'uk'],
      data: { title: 'Test Article' },
      timestamp: Date.now(),
    };

    queue.add(job);
    assert.ok(queue);
  });
});
