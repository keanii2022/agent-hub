"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { createSurface, drawText, type ColourName, type Surface } from "../engine";
import { hasGlyph, measureText } from "../engine/font";

type PixelPictureProps = {
  width: number;
  height: number;
  scale: number;
  /** Paints the picture in village pixels. Called again whenever `paintKey` changes. */
  paint(surface: Surface): void;
  paintKey: string;
  style?: CSSProperties;
};

/** A small picture painted with the village's own drawing, shown big and crisp. Only to look at. */
export function PixelPicture({ width, height, scale, paint, paintKey, style }: PixelPictureProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    const surface = createSurface(width, height);
    paint(surface);
    context.putImageData(new ImageData(surface.pixels, width, height), 0, 0);
    // The picture is painted for `paintKey`; `paint` itself is a new function on every render.
  }, [width, height, paintKey]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      aria-hidden="true"
      style={{ width: width * scale, height: height * scale, imageRendering: "pixelated", display: "block", ...style }}
    />
  );
}

type PixelTextProps = {
  text: string;
  colour: ColourName;
  scale: number;
};

/**
 * Words in the village's sign letters. The words themselves sit beside the
 * picture for a screen reader. A letter the sign font doesn't have would show
 * as a hollow box, so such words are written in ordinary type instead.
 */
export function PixelText({ text, colour, scale }: PixelTextProps) {
  if (![...text].every(hasGlyph)) return <span className="ask-plain-type">{text}</span>;
  const size = measureText(text);
  return (
    <span className="ask-pixel-text">
      <PixelPicture
        width={Math.max(1, size.width)}
        height={size.height}
        scale={scale}
        paintKey={`${text} ${colour}`}
        paint={(surface) => drawText(surface, text, 0, 0, colour)}
      />
      <span className="ask-off-screen">{text}</span>
    </span>
  );
}
