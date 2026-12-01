import React, { ReactNode, useCallback, useRef, useState } from 'react';
import { GripHorizontal } from 'lucide-react';
import type { HudWidgetId, HudWidgetOffsets } from '../../game/settings';

export interface DraggableHudPanelProps {
  id: HudWidgetId;
  offsets: HudWidgetOffsets;
  hudScale: number;
  onCommitOffset: (id: HudWidgetId, next: { x: number; y: number }) => void;
  className?: string;
  gripPosition?: 'top-right' | 'top-left' | 'top-center';
  children: ReactNode;
}

export function DraggableHudPanel({
  id,
  offsets,
  hudScale,
  onCommitOffset,
  className = '',
  gripPosition = 'top-right',
  children,
}: DraggableHudPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const offset = offsets[id] ?? { x: 0, y: 0 };
  const [liveOffset, setLiveOffset] = useState<{ x: number; y: number } | null>(null);
  const activeOffset = liveOffset ?? offset;

  const handleGripPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startY = e.clientY;
      const originX = offset.x;
      const originY = offset.y;
      const scale = Math.max(0.5, hudScale || 1);
      const rect = panelRef.current?.getBoundingClientRect();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 720;

      const clampDelta = (rawX: number, rawY: number) => {
        let nx = rawX;
        let ny = rawY;
        if (rect) {
          const dx = rawX - originX;
          const dy = rawY - originY;
          const minDx = -rect.left + 8;
          const maxDx = vw - rect.right - 8;
          const minDy = -rect.top + 8;
          const maxDy = vh - rect.bottom - 8;
          nx = originX + Math.max(minDx, Math.min(maxDx, dx)) / scale;
          ny = originY + Math.max(minDy, Math.min(maxDy, dy)) / scale;
        }
        return { x: Math.round(nx), y: Math.round(ny) };
      };

      let latest = { x: originX, y: originY };
      const onMove = (ev: PointerEvent) => {
        ev.stopPropagation();
        const rawX = originX + (ev.clientX - startX) / scale;
        const rawY = originY + (ev.clientY - startY) / scale;
        latest = clampDelta(rawX, rawY);
        setLiveOffset(latest);
      };
      const onUp = (ev: PointerEvent) => {
        ev.stopPropagation();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setLiveOffset(null);
        onCommitOffset(id, latest);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [hudScale, id, offset.x, offset.y, onCommitOffset],
  );

  const gripPosClass =
    gripPosition === 'top-left'
      ? '-top-2 left-1.5'
      : gripPosition === 'top-center'
      ? '-top-2 left-1/2 -translate-x-1/2'
      : '-top-2 right-1.5';

  return (
    <div
      ref={panelRef}
      data-hud-widget={id}
      className={`relative group ${className}`}
      style={
        activeOffset.x !== 0 || activeOffset.y !== 0
          ? { transform: `translate3d(${activeOffset.x}px, ${activeOffset.y}px, 0)` }
          : undefined
      }
    >
      <button
        type="button"
        tabIndex={-1}
        onPointerDown={handleGripPointerDown}
        title="Drag to reposition HUD panel"
        aria-label={`Move ${id} HUD panel`}
        className={`absolute ${gripPosClass} z-30 pointer-events-auto px-1.5 py-0.2 rounded-full bg-[#0b0e13]/90 border border-white/20 text-slate-400 hover:text-amber-300 hover:border-amber-400/60 opacity-45 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-grab active:cursor-grabbing shadow`}
      >
        <GripHorizontal className="w-3 h-3" />
      </button>
      {children}
    </div>
  );
}
