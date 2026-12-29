import { useState } from 'react';
import type { Board as BoardRow, Card, Column } from '../../server/db.ts';
import { api } from './api.ts';
import { AddForm, attempt, useData } from './ui.tsx';

export function Board({ id, refresh, onChanged }: { id: number; refresh: number; onChanged: () => void }) {
  const { data: board, error, reload } = useData<BoardRow & { columns: Column[] }>(`/boards/${id}`, [refresh]);
  const [open, setOpen] = useState<number>();

  if (error) return <p className="error">{error}</p>;
  if (!board) return null;

  const change = (method: string, path: string, body?: unknown) => attempt(api(method, path, body).then(reload));

  function drop(event: React.DragEvent, column: Column, position: number) {
    event.preventDefault();
    event.stopPropagation();
    const cardId = Number(event.dataTransfer.getData('text/card'));
    if (cardId) void change('PATCH', `/boards/cards/${cardId}`, { column_id: column.id, position });
  }

  function remove() {
    if (!confirm(`Delete the board "${board!.name}" and all its cards?`)) return;
    void attempt(api('DELETE', `/boards/${id}`).then(() => {
      location.hash = '';
      onChanged();
    }));
  }

  return (
    <div className="board">
      <div className="toolbar">
        <h1>{board.name}</h1>
        <AddForm placeholder="New column" button="Add" onAdd={(name) => api('POST', `/boards/${id}/columns`, { name }).then(reload)} />
        <button className="danger" onClick={remove}>Delete board</button>
      </div>
      <div className="columns">
        {board.columns.map((column) => (
          <section key={column.id} className="column" onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, column, column.cards.length)}>
            <h2>{column.name}</h2>
            <ul>
              {column.cards.map((card, index) => (
                <li key={card.id} className="card" draggable={open !== card.id}
                  onDragStart={(e) => e.dataTransfer.setData('text/card', String(card.id))}
                  onDrop={(e) => drop(e, column, index)}>
                  <button className="card-title" aria-expanded={open === card.id} onClick={() => setOpen(open === card.id ? undefined : card.id)}>{card.title}</button>
                  {open === card.id && <CardDetail card={card} columns={board.columns} change={change} />}
                </li>
              ))}
            </ul>
            <AddForm placeholder="New card" button="Add" onAdd={(title) => api('POST', `/boards/columns/${column.id}/cards`, { title }).then(reload)} />
          </section>
        ))}
      </div>
    </div>
  );
}

function CardDetail({ card, columns, change }: { card: Card; columns: Column[]; change: (method: string, path: string, body?: unknown) => Promise<unknown> }) {
  const [title, setTitle] = useState(card.title);
  const [body, setBody] = useState(card.body);
  return (
    <div className="stack">
      <input aria-label="Card title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea aria-label="Card notes" rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
      {/* Drag and drop does not work on touch screens, so moving is also a menu. */}
      <select aria-label="Column" value={card.column_id} onChange={(e) => void change('PATCH', `/boards/cards/${card.id}`, { column_id: Number(e.target.value) })}>
        {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <div className="row">
        <button className="primary" onClick={() => void change('PATCH', `/boards/cards/${card.id}`, { title, body })}>Save</button>
        <button className="danger" onClick={() => confirm('Delete this card?') && void change('DELETE', `/boards/cards/${card.id}`)}>Delete</button>
      </div>
    </div>
  );
}
