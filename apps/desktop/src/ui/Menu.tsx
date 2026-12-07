import { useEffect, useState } from 'react';

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; shortcut?: string } | { sep: true };

export interface MenuState {
  pos: { x: number; y: number } | null;
  items: MenuItem[];
  open: (e: React.MouseEvent, items: MenuItem[]) => void;
  close: () => void;
}

export function useMenu(): MenuState {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [items, setItems] = useState<MenuItem[]>([]);
  return {
    pos,
    items,
    open: (e, it) => {
      e.preventDefault();
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const isContext = e.type === 'contextmenu';
      setPos(isContext ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 4 });
      setItems(it);
    },
    close: () => setPos(null),
  };
}

export function Menu({ state }: { state: MenuState }) {
  const { pos, items, close } = state;
  useEffect(() => {
    if (!pos) return;
    const h = () => close();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', h);
    window.addEventListener('blur', h);
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('mousedown', h);
      window.removeEventListener('blur', h);
      window.removeEventListener('keydown', k);
    };
  }, [pos, close]);
  if (!pos) return null;
  const x = Math.min(pos.x, window.innerWidth - 240);
  const y = Math.min(pos.y, window.innerHeight - items.length * 32 - 16);
  return (
    <div className="menu" style={{ left: x, top: y }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        'sep' in it ? (
          <div key={i} className="menu-sep" />
        ) : (
          <div
            key={i}
            className={`menu-item ${it.danger ? 'danger' : ''} ${it.disabled ? 'disabled' : ''}`}
            onClick={() => {
              if (it.disabled) return;
              close();
              it.onClick();
            }}
          >
            <span>{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          </div>
        ),
      )}
    </div>
  );
}
