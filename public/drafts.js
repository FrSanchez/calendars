const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('calendar-builder', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transact(mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('drafts', mode);
    const result = operation(transaction.objectStore('drafts'));
    transaction.oncomplete = () => resolve(result.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('The draft could not be saved.'));
  });
}

export const listDrafts = () => transact('readonly', (store) => store.getAll());
export const getDraft = (id) => transact('readonly', (store) => store.get(id));
export const addDraft = (draft) => transact('readwrite', (store) => store.add(draft));
export const deleteDraft = (id) => transact('readwrite', (store) => store.delete(id));

export function updateDraft(id, patch) {
  return transact('readwrite', (store) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const draft = request.result;
      if (!draft) return;
      const { images, ...settings } = patch;
      Object.assign(draft, settings, { updatedAt: new Date().toISOString() });
      for (const [month, image] of Object.entries(images ?? {})) {
        if (image) draft.images[month] = image;
        else delete draft.images[month];
      }
      store.put(draft);
    };
    return request;
  });
}
