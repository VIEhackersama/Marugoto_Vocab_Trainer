/**
 * HTTP API client for Marugoto Vocab Trainer backend.
 */
import { BACKEND_OFFLINE_EVENT } from '../utils/backendStatus.js';

function notifyBackendOffline() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BACKEND_OFFLINE_EVENT));
  }
}

export async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    notifyBackendOffline();
    throw new Error('Máy chủ backend đang ngoại tuyến hoặc đang khởi động lại.');
  }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    if (result.backendOffline === true) {
      notifyBackendOffline();
    }
    const message =
      result.error ||
      (result.backendOffline
        ? 'Máy chủ backend đang ngoại tuyến hoặc đang khởi động lại.'
        : `Lỗi máy chủ (${response.status}).`);
    throw Object.assign(new Error(message), { status: response.status });
  }
  if (response.status === 204) return null;
  return response.json();
}

export async function fetchDecks() {
  return api('/api/decks');
}

export async function fetchCustomDeck() {
  return api('/api/decks/custom');
}

export async function fetchStudyCards({ deckId = 'all', mode = 'all', includeCustom = true, cardType = 'JP_TO_VI', leechOnly = false } = {}) {
  const params = new URLSearchParams({
    deckId,
    mode,
    includeCustom: String(includeCustom),
    cardType,
    leechOnly: String(leechOnly)
  });
  return api(`/api/study/cards?${params}`);
}

export async function postReview({ cardId, rating, reviewType, responseMs, cardType }) {
  return api('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId, rating, reviewType, responseMs, cardType })
  });
}

export async function updateCard(cardId, data) {
  return api(`/api/decks/cards/${cardId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

export async function updateCardsBatch(items) {
  return api('/api/decks/cards/batch', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(items)
  });
}

export async function deleteCard(cardId) {
  return api(`/api/decks/cards/${cardId}`, { method: 'DELETE' });
}

export async function createCustomCard(data) {
  return api('/api/decks/custom-card', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

export async function deleteDeck(deckId) {
  return api(`/api/decks/${deckId}`, { method: 'DELETE' });
}

export function getBackupExportUrl() {
  return '/api/backup/export';
}

export async function importBackup(data) {
  return api('/api/backup/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

export async function importBackupFile(file) {
  const formData = new FormData();
  formData.append('file', file);
  return api('/api/backup/import-file', {
    method: 'POST',
    body: formData
  });
}

