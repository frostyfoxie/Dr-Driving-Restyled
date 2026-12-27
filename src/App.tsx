import { useEffect, useRef, useState } from 'react';
import { PAINT_PRESETS } from './core/paint';
import { GameEngine, GaragePaintState } from './game/engine';

const INITIAL_GARAGE: GaragePaintState = {
  visible: false,
  carIndex: 0,
  carName: 'SUV 4X4',
  color: '#1b2028',
  isCustom: false,
  lockNote: '',
};

export default function App() {
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<HTMLCanvasElement | null>(null);
  const hudRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const [garage, setGarage] = useState<GaragePaintState>(INITIAL_GARAGE);

  useEffect(() => {
    if (!bgRef.current || !glRef.current || !hudRef.current) return;
    const engine = new GameEngine(bgRef.current, glRef.current, hudRef.current, setGarage);
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, []);

  const isPresetActive = (hex: string) => garage.color.toLowerCase() === hex.toLowerCase();
  const isCustomPickerColor = !PAINT_PRESETS.some((p) => isPresetActive(p.hex));

  return (
    <div className="drd-app">
      <canvas ref={bgRef} className="drd-canvas" style={{ zIndex: 0 }} />
      <canvas ref={glRef} className="drd-canvas" style={{ zIndex: 1 }} />
      <canvas ref={hudRef} tabIndex={1} className="drd-canvas" style={{ zIndex: 2, cursor: 'pointer' }} />

      {garage.visible && (
        <div
          className="drd-paint-bar"
          data-testid="garage-paint-bar"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {PAINT_PRESETS.map((preset) => {
            const active = isPresetActive(preset.hex);
            return (
              <button
                key={preset.id}
                type="button"
                aria-label={preset.label}
                aria-pressed={active}
                data-testid={`paint-swatch-${preset.id}`}
                onClick={() => engineRef.current?.setCarColor(preset.hex)}
                className={`drd-paint-swatch${active ? ' is-active' : ''}`}
                style={{ backgroundColor: preset.hex }}
              />
            );
          })}

          <button
            type="button"
            aria-label="Color"
            data-testid="paint-custom-btn"
            onClick={() => colorInputRef.current?.click()}
            className={`drd-paint-swatch drd-paint-wheel${isCustomPickerColor ? ' is-active' : ''}`}
            style={{
              background: isCustomPickerColor
                ? garage.color
                : 'conic-gradient(#e03131, #f59f00, #40c057, #228be6, #ae3ec9, #e03131)',
            }}
          >
            <input
              ref={colorInputRef}
              type="color"
              data-testid="paint-color-input"
              aria-label="Color"
              value={garage.color}
              onInput={(e) => engineRef.current?.setCarColor((e.target as HTMLInputElement).value)}
              onChange={(e) => engineRef.current?.setCarColor(e.target.value)}
              className="drd-paint-input"
            />
          </button>

          {garage.isCustom && (
            <button
              type="button"
              aria-label="Reset"
              data-testid="paint-reset-btn"
              onClick={() => engineRef.current?.resetCarColor()}
              className="drd-paint-reset"
            >
              ↺
            </button>
          )}
        </div>
      )}
    </div>
  );
}
