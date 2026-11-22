import React, { useState, useEffect, useCallback } from 'react';
import { startWindowResize } from '../api';

interface WindowResizeHandlesProps {
  remoteClient?: boolean;
}

export default function WindowResizeHandles({ remoteClient = false }: WindowResizeHandlesProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  const checkMaximized = useCallback(async () => {
    if (typeof (window as any).riftopsIsWindowMaximized === 'function') {
      try {
        const val = await (window as any).riftopsIsWindowMaximized();
        setIsMaximized(Boolean(val));
      } catch {
        // Ignore in browser
      }
    } else {
      try {
        const res = await fetch('/api/window/state');
        if (res.ok) {
          const data = await res.json();
          setIsMaximized(Boolean(data.maximized));
        }
      } catch {
        // Ignore in browser
      }
    }
  }, []);

  useEffect(() => {
    checkMaximized();
    const handleResize = () => {
      checkMaximized();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [checkMaximized]);

  if (remoteClient || isMaximized) {
    return null;
  }

  const handleMouseDown = (e: React.MouseEvent, edge: string) => {
    // Only left button initiates resize
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    startWindowResize(edge);
  };

  return (
    <div className="riftops-window-resize-handles" aria-hidden="true">
      {/* 4 Edges */}
      <div
        className="resize-handle resize-top"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'top')}
      />
      <div
        className="resize-handle resize-bottom"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'bottom')}
      />
      <div
        className="resize-handle resize-left"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'left')}
      />
      <div
        className="resize-handle resize-right"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'right')}
      />

      {/* 4 Corners */}
      <div
        className="resize-handle resize-top-left"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'top-left')}
      />
      <div
        className="resize-handle resize-top-right"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'top-right')}
      />
      <div
        className="resize-handle resize-bottom-left"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'bottom-left')}
      />
      <div
        className="resize-handle resize-bottom-right"
        title="Resize window"
        onMouseDown={(e) => handleMouseDown(e, 'bottom-right')}
      />
    </div>
  );
}
