
import { GoogleGenAI, Type, Modality } from "@google/genai";

// Model Constants
const MODEL_IMAGE = "gemini-3-pro-image-preview";
const MODEL_TEXT = "gemini-3-flash-preview";
const MODEL_TTS = "gemini-2.5-flash-preview-tts";

// Custom Key for Image Model (User override from settings)
let customImageApiKey = "";
if (typeof window !== "undefined") {
    customImageApiKey = localStorage.getItem("custom_image_key") || "";
}

export const setCustomImageKey = (key: string) => {
    customImageApiKey = key;
    if (typeof window !== "undefined") {
        localStorage.setItem("custom_image_key", key);
    }
};

export const clearCustomImageKey = () => {
    customImageApiKey = "";
    if (typeof window !== "undefined") {
        localStorage.removeItem("custom_image_key");
    }
};

export const getCustomImageKey = () => customImageApiKey;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function runAI<T>(
  operationName: string, 
  modelName: string,
  operation: (ai: GoogleGenAI) => Promise<T>,
  maxRetries = 4 // Increased default retries
): Promise<T> {
  const isHighEndTask = modelName === "gemini-3-pro-image-preview";
  const activeKey = (isHighEndTask && customImageApiKey) ? customImageApiKey : (process.env.API_KEY || "");
  
  if (!activeKey) {
      console.warn(`[${operationName}] No API Key found for model: ${modelName}`);
  }

  let lastError: any;
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const ai = new GoogleGenAI({ apiKey: activeKey });
      return await operation(ai);
    } catch (error: any) {
      lastError = error;
      const status = String(error.status || error.code || "");
      const message = String(error.message || "").toUpperCase();

      const isRateLimit = status === "429" || message.includes("RESOURCE_EXHAUSTED") || message.includes("QUOTA");
      
      const isRetryable = 
        isRateLimit || 
        status === "500" || status === "503" || 
        message.includes("INTERNAL") || message.includes("SERVICE_UNAVAILABLE");

      if (isRetryable && attempt < maxRetries) {
        // If it's a rate limit (429), we need a significantly longer wait time (4s+)
        // If it's a server error (500), a shorter backoff is fine.
        const baseDelay = isRateLimit ? 4000 : 1000;
        
        // Exponential backoff: 4s -> 8s -> 16s for rate limits
        const backoffFactor = Math.pow(2, attempt);
        const jitter = Math.random() * 1000;
        
        const delay = (baseDelay * backoffFactor) + jitter;
        
        console.warn(`[${operationName}] Model: ${modelName} | Attempt ${attempt + 1} failed (${status}). Retrying in ${Math.round(delay)}ms...`);
        
        await sleep(delay);
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

export const editPanelImage = async (base64Image: string, instruction: string): Promise<string | null> => {
    return await runAI(`Edit Image`, MODEL_IMAGE, async (ai) => {
            const response = await ai.models.generateContent({
            model: MODEL_IMAGE,
            contents: {
                parts: [
                    { inlineData: { mimeType: "image/jpeg", data: base64Image } },
                    { text: `${instruction}. STRICTLY MAINTAIN ORIGINAL 2D COMIC STYLE.` },
                ],
            },
            config: {
                imageConfig: { aspectRatio: "1:1", imageSize: "1K" }
            }
        });
        
        for (const part of response.candidates[0].content.parts) {
            if (part.inlineData) return part.inlineData.data;
        }
        return null;
    });
};

// Helper: Trim uniform borders from a single canvas
const trimCanvas = (canvas: HTMLCanvasElement, tolerance = 40, scanLimit = 0.2): HTMLCanvasElement => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return canvas;
    
    const w = canvas.width;
    const h = canvas.height;
    const id = ctx.getImageData(0, 0, w, h);
    const data = id.data;
    
    const isRowSolid = (y: number) => {
        const idx0 = (y * w) * 4;
        const r = data[idx0], g = data[idx0+1], b = data[idx0+2];
        for (let x = 1; x < w; x++) {
            const idx = (y * w + x) * 4;
            if (Math.abs(data[idx] - r) > tolerance || Math.abs(data[idx+1] - g) > tolerance || Math.abs(data[idx+2] - b) > tolerance) return false;
        }
        return true;
    };

    const isColSolid = (x: number) => {
        const idx0 = x * 4;
        const r = data[idx0], g = data[idx0+1], b = data[idx0+2];
        for (let y = 1; y < h; y++) {
            const idx = (y * w + x) * 4;
            if (Math.abs(data[idx] - r) > tolerance || Math.abs(data[idx+1] - g) > tolerance || Math.abs(data[idx+2] - b) > tolerance) return false;
        }
        return true;
    };

    let top = 0, bottom = h, left = 0, right = w;
    // Scan inward to find content
    for (let y = 0; y < h * scanLimit; y++) { if (!isRowSolid(y)) { top = y; break; } }
    for (let y = h - 1; y > h * (1 - scanLimit); y--) { if (!isRowSolid(y)) { bottom = y + 1; break; } }
    for (let x = 0; x < w * scanLimit; x++) { if (!isColSolid(x)) { left = x; break; } }
    for (let x = w - 1; x > w * (1 - scanLimit); x--) { if (!isColSolid(x)) { right = x + 1; break; } }
    
    const cropW = right - left;
    const cropH = bottom - top;
    
    // Safety check: if we cropped everything or nothing, return original
    if (cropW <= 0 || cropH <= 0 || (cropW === w && cropH === h)) return canvas;
    
    const dest = document.createElement('canvas');
    dest.width = cropW;
    dest.height = cropH;
    const destCtx = dest.getContext('2d');
    destCtx?.drawImage(canvas, left, top, cropW, cropH, 0, 0, cropW, cropH);
    return dest;
};

/**
 * Splits a grid image into N individual frames (cols x rows).
 */
const splitGridImage = async (base64Grid: string, cols: number, rows: number): Promise<string[]> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) { resolve([]); return; }

            ctx.drawImage(img, 0, 0);

            // Use full dimensions for split calculation
            const cellW = canvas.width / cols;
            const cellH = canvas.height / rows;
            
            const frames: string[] = [];
            const frameCanvas = document.createElement('canvas');
            const frameCtx = frameCanvas.getContext('2d');
            
            if (!frameCtx) { resolve([]); return; }

            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const sx = c * cellW;
                    const sy = r * cellH;
                    
                    frameCanvas.width = cellW;
                    frameCanvas.height = cellH;
                    frameCtx.clearRect(0, 0, cellW, cellH);
                    
                    // Extract slice from original canvas
                    frameCtx.drawImage(
                        canvas, 
                        sx, sy, cellW, cellH, 
                        0, 0, cellW, cellH
                    );
                    
                    // PASS 2: Trim the individual frame to remove artifacts
                    const finalFrameCanvas = trimCanvas(frameCanvas, 40, 0.15);
                    
                    frames.push(finalFrameCanvas.toDataURL('image/jpeg', 0.9).split(',')[1]);
                }
            }
            resolve(frames);
        };
        img.onerror = (e) => reject(e);
        img.src = `data:image/jpeg;base64,${base64Grid}`;
    });
};

export interface AnimationResult {
    frames: (string | null)[];
    rawGrid: string | null;
}

export const generateAnimationFrames = async (
    base64Image: string, 
    onFrame: (frame: string | null, index: number) => void,
    is3D: boolean = false, 
    aspectRatio: string = "1:1"
): Promise<AnimationResult> => {
    const sharedSeed = Math.floor(Math.random() * 1000000);
    
    // --- ASPECT RATIO IDENTIFICATION LOGIC ---
    // Snaps to 1:1 or 16:9 for AI image configuration
    const canvasAspectRatio = (aspectRatio === "1:1") ? "1:1" : "16:9";

    const cols = 4;
    const rows = 4;
    const totalFrames = 16;

    // --- CONSOLE LOGGING FOR DEBUGGING ---
    console.group("Gemini Animation Generation");
    console.log(`Cell Aspect Ratio: ${aspectRatio}`);
    console.log(`Strategy: 4x4 Grid (Unified)`);
    console.log(`Target Canvas Ratio: ${canvasAspectRatio}`);
    console.groupEnd();

   const styleConstraint = is3D
    ? "STYLE_TRANSFER_MODE: 3D_RENDER. IGNORE original 2D flatness. Transform characters into high-fidelity 3D Pixar-style models with volumetric lighting, ambient occlusion, and ray-traced reflections."
    : "STYLE_TRANSFER_MODE: 2D_COMIC. Maintain original flat inking style.";


    const prompt = `<system_instruction>create a frame by frame animation sequence. ACT AS A TECHNICAL DRAFTSMAN. Generate a mathematically perfect 4x4 template. Within each cell of that template</system_instruction>

  <critical_rule>
    IMPORTANT RULES:
    - OUTPUT LAYOUT: STRICTLY 4 columns by 4 rows. Total 16 frames.
    - YOU MUST determine the most appropriate movement in a logical sequential way. ALWAYS create a new frames with a different body movement if characters are present in the image.
    - EACH new frame MUST be different from the previous frame.
    - DO NOT change the spatial location of characters and large or big objects, such as cars, buildings, ships and so on.
    - This MUST BE the same original characters with small motion changes (this include animals), such as small body position changes and expression shifts. 
    - It MUST move hands, arms, head, legs and hair when appropriate.
    - For characters, it MUST make their eye blinks and mouth moving to simulate they are talking.
    - In outdoor images which include trees or plants, MUST move the trees or plants leaves to simulate wind.
    - NO new characters and DO NOT remove characters. DO NOT duplicate characters.
    - Preserve original vibes and emotions. Preserve characters gender. 
    - NO new speech bubbles. DO NOT change the text in speech bubbles. DO NOT remove existing speech bubbles.
  </critical_rule>

  <spatial_anchors>
    - CHARACTER POSITIONS ARE FIXED: The character on the LEFT of the original image MUST stay on the LEFT in all 16 panels.
    - The character on the RIGHT of the original image MUST stay on the RIGHT in all 16 panels.
    - DO NOT SWAP CHARACTER LOCATIONS. DO NOT MIRROR OR FLIP THE IMAGE.
    - CAMERA: Use a static, locked tripod camera perspective. No camera movement.
    </spatial_anchors>

    <visual_constraints>
    - MATHEMATICAL PRECISION: The grid MUST be perfectly uniform. 
    - EQUIDISTANT: Every single panel must have the EXACT same pixel width and height.
    - STRAIGHT EDGES: All horizontal lines must be perfectly level. All vertical lines must be perfectly plumb and continuous from top to edge.
    - ALIGNMENT: The borders between panels MUST form a perfect cross (+) at every intersection.
    </visual_constraints>

   <task_specs>
    STYLING:
    ${styleConstraint} 

    OUTPUT INSTRUCTIONS:
    - MUST always consist of a seamless ${cols}x${rows} grid image containing exactly ${totalFrames} frames ONLY.
   </task_specs>

   <visual_constraints>
    STRICT LAYOUT REQUIREMENTS:
    - EXTEND ARTWORK TO THE EXACT EDGES. FULL BLEED.
    - NO WHITE BORDERS OR NO PADDING AT THE EDGES. NO WHITE OR BLANK SPACES.
    - SEPARATE PANELS ONLY WITH A SINGLE THIN BLACK LINE.
    </visual_constraints>
    
`;

    try {
        const gridBase64 = await runAI(`Gen Animation Grid`, MODEL_IMAGE, async (ai) => {
            const response = await ai.models.generateContent({
                model: MODEL_IMAGE,
                contents: {
                    parts: [
                        { inlineData: { mimeType: "image/jpeg", data: base64Image } },
                        { text: prompt },
                    ],
                },
                config: {
                    temperature: is3D ? 0.15 : 0.3, 
                    imageConfig: { 
                      aspectRatio: canvasAspectRatio as any, 
                      imageSize: "1K" 
                    }
                }
            });
            
            for (const part of response.candidates[0].content.parts) {
                if (part.inlineData) return part.inlineData.data;
            }
            return null;
        });

        if (gridBase64) {
            const frames = await splitGridImage(gridBase64, cols, rows);
            frames.forEach((f, i) => onFrame(f, i));
            return { frames, rawGrid: gridBase64 };
        }
        return { frames: [], rawGrid: null };
    } catch (e) {
        console.error(`Grid generation failed`, e);
        return { frames: [], rawGrid: null };
    }
};

export const analyzePanel = async (base64Image: string): Promise<any> => {
    return runAI(`Analyze Panel`, MODEL_TEXT, async (ai) => {
        const response = await ai.models.generateContent({
            model: MODEL_TEXT,
            contents: {
                parts: [
                    { inlineData: { mimeType: "image/jpeg", data: base64Image } },
                    { text: `Analyze comic panel. 
                        1. Narration: Write a 1-sentence dramatic narration describing the visual action. Do not include text from bubbles.
                        2. Mood: 1-word mood.
                        3. Dialogue: Extract text ONLY from visible speech bubbles. 
                        
                        CRITICAL GENDER IDENTIFICATION:
                        For each speaker, identify if they are: 'male', 'female', 'boy', or 'girl'.
                        - Use 'male' or 'female' for adults.
                        - Use 'boy' or 'girl' for children based on visual cues (hair, clothing, facial features).
                        
                        STRICT RULES FOR DIALOGUE:
                        - IF NO SPEECH BUBBLES ARE PRESENT, RETURN AN EMPTY DIALOGUE LIST [].
                        - Do NOT invent dialogue based on the scene.
                        - Do not treat rectangular narration captions as spoken dialogue.
                        - If a character speaks in two separate bubbles, list them as TWO separate dialogue entries.` },
                ],
            },
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        narration: { type: Type.STRING },
                        mood: { type: Type.STRING },
                        dialogue: {
                            type: Type.ARRAY,
                            items: {
                                type: Type.OBJECT,
                                properties: {
                                    speaker: { type: Type.STRING },
                                    text: { type: Type.STRING },
                                    gender: { type: Type.STRING, enum: ['male', 'female', 'boy', 'girl'] }
                                }
                            }
                        }
                    }
                }
            }
        });
        return JSON.parse(response.text || "{}");
    });
};

export const generateNarratorVoice = async (text: string): Promise<string | null> => {
    if (!text) return null;
    return runAI(`Generate Narrator`, MODEL_TTS, async (ai) => {
        const response = await ai.models.generateContent({
            model: MODEL_TTS,
            contents: [{ parts: [{ text: text.trim() }] }],
            config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                    voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: 'Kore' }
                    }
                }
            }
        });
        return response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || null;
    });
};

export const generateDialogueVoice = (dialogue: any[]): Promise<string | null>[] => {
    if (!dialogue) return [];
    return dialogue.map(async (line) => {
        if (!line.text) return null;
        return runAI(`Generate Dialogue`, MODEL_TTS, async (ai) => {
            // MAPPING: male -> Fenrir (Adult Male), female -> Kore (Adult Female), boy -> Puck (Boy), girl -> Zephyr (Girl/Soft)
            const voiceName = 
                line.gender === 'male' ? 'Fenrir' : 
                line.gender === 'female' ? 'Kore' : 
                line.gender === 'boy' ? 'Puck' : 'Zephyr';

            const response = await ai.models.generateContent({
                model: MODEL_TTS,
                contents: [{ parts: [{ text: line.text.trim() }] }],
                config: {
                    responseModalities: [Modality.AUDIO],
                    speechConfig: {
                        voiceConfig: {
                            prebuiltVoiceConfig: { voiceName }
                        }
                    }
                }
            });
            return response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || null;
        });
    });
};
