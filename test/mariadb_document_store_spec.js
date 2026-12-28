/* global it, describe */
import assert from 'node:assert';
import Store from '../lib/document_stores/mariadb.js';

const set = (store, key, data, skipExpire) =>
  new Promise(resolve => store.set(key, data, resolve, skipExpire));
const get = (store, key, skipExpire) =>
  new Promise(resolve => store.get(key, resolve, skipExpire));

describe('mariadb_document_store', function() {
  let queries;
  let released;
  let store;

  beforeEach(function() {
    queries = [];
    released = 0;
    store = Object.create(Store.prototype);
    store.expireJS = 60;
    store.pool = {
      getConnection: () => Promise.resolve({
        query: async (...args) => {
          queries.push(args);
          if (args[0].startsWith('SELECT')) {
            return [{ id: 1, value: 'stored value', expiration: null }];
          }
          return [];
        },
        release: () => { released++; }
      })
    };
  });

  it('stores values with expiration using MariaDB placeholders', async function() {
    const data = Buffer.from('stored value');
    assert.equal(await set(store, 'document-key', data), true);

    assert.equal(queries.length, 1);
    assert.match(queries[0][0], /INSERT INTO entries/);
    assert.deepEqual(queries[0][1].slice(0, 2), ['document-key', data]);
    assert.ok(queries[0][1][2] > Math.floor(Date.now() / 1000));
    assert.equal(released, 1);
  });

  it('retrieves values and refreshes expiration', async function() {
    assert.equal(await get(store, 'document-key'), 'stored value');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(queries.length, 2);
    assert.match(queries[0][0], /SELECT id, `value`, expiration/);
    assert.match(queries[1][0], /UPDATE entries SET expiration/);
    assert.deepEqual(queries[1][1].slice(1), [1]);
    assert.equal(released, 1);
  });
});
