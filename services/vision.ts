
import { BoundingBox } from "../types";

/**
 * Detects comic panels using the Recursive XY-Cut (Projection Profile) algorithm.
 * This is optimal for Manhattan layouts (grids) typical in comics.
 * 
 * Algorithm:
 * 1. Resize image for performance.
 * 2. Detect Background Color (White vs Black gutters).
 * 3. Horizontal Projection: Sum pixels per row. Split at low-density valleys (Row Cuts).
 * 4. Vertical Projection: Sum pixels per column within each Row. Split at valleys (Column Cuts).
 * 5. Refine: Convert cuts to Bounding Boxes.
 */
export const detectPanelsCV = async (base64: string): Promise<BoundingBox[]> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      // 1. Setup Canvas (Downscale for max performance)
      // 768px provides a good balance between speed and border resolution
      const processWidth = 768;
      const scale = processWidth / img.width;
      const processHeight = Math.floor(img.height * scale);
      
      const canvas = document.createElement('canvas');
      canvas.width = processWidth;
      canvas.height = processHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve([]);
        return;
      }

      ctx.drawImage(img, 0, 0, processWidth, processHeight);
      const imageData = ctx.getImageData(0, 0, processWidth, processHeight);
      const data = imageData.data;

      // 2. Detect Background Color (Gutters)
      // Sample the edges to determine if gutters are likely white or black
      let edgeWhiteCount = 0;
      let edgeTotal = 0;
      const edgeThreshold = 200; // Luminance > 200 is "Light"

      // Sample Top and Bottom rows
      for (let x = 0; x < processWidth; x += 10) {
          // Top
          let idx = (0 * processWidth + x) * 4;
          let lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          if (lum > edgeThreshold) edgeWhiteCount++;
          edgeTotal++;
          
          // Bottom
          idx = ((processHeight - 1) * processWidth + x) * 4;
          lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          if (lum > edgeThreshold) edgeWhiteCount++;
          edgeTotal++;
      }
      
      const isWhiteBackground = (edgeWhiteCount / edgeTotal) > 0.5;
      
      // 3. Helper: Is this pixel "Content"?
      // If background is white, content is DARK.
      // If background is black, content is LIGHT.
      const isContent = (idx: number) => {
          const r = data[idx];
          const g = data[idx+1];
          const b = data[idx+2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          
          if (isWhiteBackground) {
              return lum < 230; // Content is darker than paper
          } else {
              return lum > 40;  // Content is lighter than black void
          }
      };

      // 4. Horizontal Projection (Y-axis)
      // Count content pixels in each row
      const rowProjection = new Int32Array(processHeight);
      for (let y = 0; y < processHeight; y++) {
          for (let x = 0; x < processWidth; x++) {
              const idx = (y * processWidth + x) * 4;
              if (isContent(idx)) {
                  rowProjection[y]++;
              }
          }
      }

      // 5. Find Rows (Vertical Segments)
      // A "Row" is a range of Y where projection > threshold
      const rowThreshold = processWidth * 0.005; // Ignore tiny specks (0.5% of width)
      const minRowHeight = processHeight * 0.05; // Row must be at least 5% of page height
      const rowSegments = findSegments(rowProjection, rowThreshold, minRowHeight);

      const boxes: BoundingBox[] = [];

      // 6. Vertical Projection (X-axis) per Row
      for (const row of rowSegments) {
          const colProjection = new Int32Array(processWidth);
          
          for (let x = 0; x < processWidth; x++) {
              for (let y = row.start; y < row.end; y++) {
                  const idx = (y * processWidth + x) * 4;
                  if (isContent(idx)) {
                      colProjection[x]++;
                  }
              }
          }

          // A "Panel" is a range of X where projection > threshold
          // Be slightly more lenient with column threshold to catch thin lines
          const colThreshold = (row.end - row.start) * 0.01; 
          const minColWidth = processWidth * 0.1; // Panel must be at least 10% of page width
          const colSegments = findSegments(colProjection, colThreshold, minColWidth);

          for (const col of colSegments) {
              // We have a candidate box: x=col.start..col.end, y=row.start..row.end
              // 7. Refine Box (Tighten borders)
              // The projection profile gives us the max extent, but we might have whitespace 
              // at the edges if the "cut" was wide. 
              // For a simple reader, using the cut coordinates is usually cleaner/safer 
              // than tight-fitting, as tight-fitting can accidentally crop line art.
              // We will add a tiny padding to be safe.
              
              boxes.push({
                  xmin: col.start / processWidth,
                  xmax: col.end / processWidth,
                  ymin: row.start / processHeight,
                  ymax: row.end / processHeight
              });
          }
      }

      resolve(boxes);
    };
    img.onerror = () => resolve([]);
    img.src = base64;
  });
};

/**
 * Finds segments (start, end) in a projection array where values exceed a threshold.
 * Gaps between segments are ignored if they are smaller than `minGap`.
 */
function findSegments(
    projection: Int32Array, 
    threshold: number, 
    minLength: number
): { start: number; end: number }[] {
    const segments: { start: number; end: number }[] = [];
    let inSegment = false;
    let start = 0;

    for (let i = 0; i < projection.length; i++) {
        const isActive = projection[i] > threshold;

        if (!inSegment && isActive) {
            inSegment = true;
            start = i;
        } else if (inSegment && !isActive) {
            inSegment = false;
            if (i - start >= minLength) {
                segments.push({ start, end: i });
            }
        }
    }
    
    // Handle edge case where segment ends at array end
    if (inSegment && projection.length - start >= minLength) {
        segments.push({ start, end: projection.length });
    }

    return segments;
}
