import React, { useState, useEffect, useCallback } from 'react';
import { startWindowResize } from '../api';
import type { DesktopWindowBridge } from '../types';

interface WindowResizeHandlesProps {
  remoteClient?: boolean;
  platform?: string;
}

export default function WindowResizeHandles({ remoteClient = false, platform = '' }: WindowResizeHandlesProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const bridge = (typeof window !== 'undefined' ? (window as unknown as DesktopWindowBridge) : {}) as DesktopWindowBridge;
  const isMacOS = platform === 'darwin' || (!platform && typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent) && typeof bridge.riftopsStartWindowResize !== 'function');

  const checkMaximized = useCallback(async () => {
    const winBridge = window as unknown as DesktopWindowBridge;
    if (typeof winBridge.riftopsIsWindowMaximized === 'function') {
      try {
        const val = await winBridge.riftopsIsWindowMaximized();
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

  if (remoteClient || isMaximized || isMacOS) {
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
