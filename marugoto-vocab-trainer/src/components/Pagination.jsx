import React, { useEffect, useState } from 'react';
import { clampPage } from '../utils/pagination.js';

export function Pagination({ page, totalPages, summary, disabled = false, onPageChange }) {
  const max = Math.max(1, totalPages || 1);
  const [draft, setDraft] = useState(String(page));

  useEffect(() => {
    setDraft(String(page));
  }, [page]);

  function commit() {
    const target = clampPage(draft, max);
    if (target === null) {
      setDraft(String(page));
      return;
    }
    setDraft(String(target));
    if (target !== page) onPageChange(target);
  }

  return (
    <div className="catalog-pagination">
      <button
        type="button"
        className="button-secondary"
        disabled={disabled || page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        Trước
      </button>

      <form
        className="pagination-jump"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          commit();
        }}
      >
        <label className="pagination-label">
          Trang
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={max}
            aria-label="Đi tới trang"
            className="pagination-input"
            value={draft}
            disabled={disabled || max <= 1}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
          />
        </label>
        <span className="pagination-total">/ {max}</span>
        <button
          type="submit"
          className="pagination-go"
          disabled={disabled || max <= 1}
        >
          Đi
        </button>
        {summary && <span className="pagination-summary">· {summary}</span>}
      </form>

      <button
        type="button"
        className="button-secondary"
        disabled={disabled || page >= max}
        onClick={() => onPageChange(page + 1)}
      >
        Sau
      </button>
    </div>
  );
}
