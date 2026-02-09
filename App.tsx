
import React, { useState, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Edit2, Mic, Sparkles, Loader2, X, RotateCcw, Box, Settings, Key, Save, Bug, Activity, ShieldCheck, Trash2, AlertTriangle, CheckCircle2, Volume2, VolumeX, Zap, Download, FileImage, Eye, LayoutGrid, ArrowRight, Scaling, Cloud } from 'lucide-react';
import { editPanelImage, generateAnimationFrames, analyzePanel, generateNarratorVoice, generateDialogueVoice, setCustomImageKey, getCustomImageKey, clearCustomImageKey } from './services/gemini';
import { detectPanelsCV } from './services/vision';
import { base64ToUint8Array, decodeAudioData } from './services/audioUtils';
import { getCloudFunctionUrl, setCloudFunctionUrl } from './services/storage';
import { BoundingBox, ComicPanel, AppMode } from './types';
import LiveChat from './components/LiveChat';
import { LibraryView } from './components/LibraryView';
import { motion, AnimatePresence } from 'framer-motion';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.379/build/pdf.worker.min.mjs`;

function App() {
  const [mode, setMode] = useState<AppMode>(AppMode.LIBRARY);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{width: number, height: number} | null>(null);
  const [panels, setPanels] = useState<ComicPanel[]>([]);
  const [activePanelIndex, setActivePanelIndex] = useState<number>(-1);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState("");
  
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [is3DMode, setIs3DMode] = useState(false);
  const [editPrompt, setEditPrompt] = useState("");
  const [isProcessingEdit, setIsProcessingEdit] = useState(false);
  
  const [isDebugMode, setIsDebugMode] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [debugRawGrid, setDebugRawGrid] = useState<string | null>(null);
  const [debugSourceImage, setDebugSourceImage] = useState<string | null>(null);
  const [editedPanels, setEditedPanels] = useState<Record<number, string>>({});

  const [isMuted, setIsMuted] = useState(false);
  const [audioCache, setAudioCache] = useState<Record<string, (string | null)[]>>({});
  const [analysisCache, setAnalysisCache] = useState<Record<string, any>>({});
  const [quotaSavedCount, setQuotaSavedCount] = useState(0);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [customKeyInput, setCustomKeyInput] = useState(getCustomImageKey());
  const [cloudUrlInput, setCloudUrlInput] = useState(getCloudFunctionUrl());
  const [hasApiKey, setHasApiKey] = useState(false);

  const [animationFrames, setAnimationFrames] = useState<(string | null | undefined)[]>([]);
  const [currentFrameIndex, setCurrentFrameIndex] = useState(0);
  const [isAutoGenLoading, setIsAutoGenLoading] = useState(false);

  const [modelStatus, setModelStatus] = useState<Record<string, { status: 'ok' | 'error' | 'exhausted', msg?: string }>>({
      'gemini-3-pro-image-preview': { status: 'ok' },
      'gemini-3-flash-preview': { status: 'ok' },
      'gemini-2.5-flash-preview-tts': { status: 'ok' }
  });
  
  const audioCtxRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const [isNavLocked, setIsNavLocked] = useState(false);
  const activePanelRef = useRef<number>(activePanelIndex);
  const [zoom, setZoom] = useState(1);

  const updateModelStatus = (model: string, status: 'ok' | 'error' | 'exhausted', msg?: string) => {
      setModelStatus(prev => ({ ...prev, [model]: { status, msg } }));
  };
  
  const handleSelectKey = async () => {
    if (window.aistudio && window.aistudio.openSelectKey) {
        await window.aistudio.openSelectKey();
        setHasApiKey(true);
    }
  };

  useEffect(() => {
    const checkKey = async () => {
        if (window.aistudio && window.aistudio.hasSelectedApiKey) {
            const hasKey = await window.aistudio.hasSelectedApiKey();
            setHasApiKey(hasKey);
        }
    };
    checkKey();
  }, []);

  useEffect(() => { activePanelRef.current = activePanelIndex; }, [activePanelIndex]);

  useEffect(() => {
    const validCount = animationFrames.filter(f => typeof f === 'string').length;
    if (validCount <= 1) return;
    const interval = setInterval(() => {
        setCurrentFrameIndex(prev => {
            let next = (prev + 1) % animationFrames.length;
            let loops = 0;
            while (typeof animationFrames[next] !== 'string' && loops < animationFrames.length) {
                next = (next + 1) % animationFrames.length;
                loops++;
            }
            return next;
        });
    }, 300); 
    return () => clearInterval(interval);
  }, [animationFrames]);

  const handleLocalUpload = async (file: File) => {
    setIsLoading(true); setLoadingMessage("Scanning file..."); setIsNavLocked(false);
    setEditedPanels({}); setAnimationFrames([]); setAudioCache({}); setAnalysisCache({}); setQuotaSavedCount(0);
    setDebugRawGrid(null); setDebugSourceImage(null);
    setImageDimensions(null);

    if (file.type === 'application/pdf') {
        const fileReader = new FileReader();
        fileReader.onload = async function() {
            try {
                const typedarray = new Uint8Array(this.result as ArrayBuffer);
                const pdf = await pdfjsLib.getDocument({ data: typedarray }).promise;
                setPdfDoc(pdf); setTotalPages(pdf.numPages); setCurrentPage(1);
                await loadPdfPage(pdf, 1);
            } catch (e) { 
                setIsLoading(false);
            }
        };
        fileReader.readAsArrayBuffer(file);
    } else {
        setPdfDoc(null); setTotalPages(0);
        const reader = new FileReader();
        reader.onload = async (e) => await processImage(e.target?.result as string);
        reader.readAsDataURL(file);
    }
  };

  const handleLibrarySelect = async (url: string, type: string) => {
      setIsLoading(true); setLoadingMessage("Loading from Cloud...");
      try {
          const response = await fetch(url);
          if (!response.ok) throw new Error("Download Error");
          const blob = await response.blob();
          handleLocalUpload(new File([blob], "cloud_comic", { type }));
      } catch (e: any) { 
          setLoadingMessage(`Error: ${e.message}`);
          setTimeout(() => setIsLoading(false), 3000);
      }
  };

  const loadPdfPage = async (pdf: any, pageNum: number) => {
      setLoadingMessage(`Rendering page ${pageNum}...`);
      try {
          const page = await pdf.getPage(pageNum);
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (context) {
              canvas.height = viewport.height; canvas.width = viewport.width;
              await page.render({ canvasContext: context, viewport }).promise;
              await processImage(canvas.toDataURL('image/jpeg'));
          }
      } catch (e) { setIsLoading(false); }
  };

  const changePage = async (delta: number) => {
      if (!pdfDoc) return;
      const newPage = currentPage + delta;
      if (newPage >= 1 && newPage <= totalPages) {
          setIsLoading(true); setCurrentPage(newPage); setActivePanelIndex(-1); setPanels([]); setEditedPanels({}); setAnimationFrames([]); setIsNavLocked(false);
          await loadPdfPage(pdfDoc, newPage);
      }
  };

  const processImage = async (src: string) => {
      setImageSrc(src); setLoadingMessage("Extracting panels...");
      
      const img = new Image();
      img.src = src;
      await new Promise((resolve) => { img.onload = resolve; });
      setImageDimensions({ width: img.width, height: img.height });

      try {
        const boxes = await detectPanelsCV(src);
        if (boxes.length <= 1) {
            setPanels([{ id: 'panel-full', box: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 } }]);
            setActivePanelIndex(-1);
        } else {
            setPanels(boxes.map((box, i) => ({ id: `panel-${i}`, box })));
            setActivePanelIndex(0);
        }
        setMode(AppMode.READING); setZoom(1);
      } catch (err) { 
          console.error(err);
      } finally { setIsLoading(false); }
  };

  const handlePanelChange = (direction: 'next' | 'prev') => {
    if (isNavLocked) return;
    if (panels.length <= 1) {
         if (direction === 'next' && pdfDoc && currentPage < totalPages) changePage(1);
         else if (direction === 'prev' && pdfDoc && currentPage > 1) changePage(-1);
         return;
    }
    if (direction === 'next' && activePanelIndex === panels.length - 1) { if (pdfDoc && currentPage < totalPages) { changePage(1); return; } }
    if (direction === 'prev' && activePanelIndex === 0) { if (pdfDoc && currentPage > 1) { changePage(-1); return; } }
    setActivePanelIndex(prev => Math.max(0, Math.min(direction === 'next' ? prev + 1 : prev - 1, panels.length - 1)));
  };

  const cropImage = (src: string, box: BoundingBox, maxWidth: number = 512): Promise<string> => {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const w = img.width, h = img.height;
            const sx = box.xmin * w, sy = box.ymin * h, sW = (box.xmax - box.xmin) * w, sH = (box.ymax - box.ymin) * h;
            const scale = Math.min(1, maxWidth / sW);
            canvas.width = sW * scale; canvas.height = sH * scale;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, sx, sy, sW, sH, 0, 0, canvas.width, canvas.height);
            }
            resolve(canvas.toDataURL('image/jpeg', 0.9));
        };
        img.src = src;
    });
  };

  const handleEditImage = async () => {
    if (!editPrompt.trim() || activePanelIndex === -1 || !imageSrc) return;
    setIsProcessingEdit(true);
    try {
        const panel = panels[activePanelIndex];
        const cropped = await cropImage(imageSrc, panel.box, 512);
        const resultBase64 = await editPanelImage(cropped.split('base64,')[1], editPrompt);
        if (resultBase64) {
             setEditedPanels(prev => ({ ...prev, [activePanelIndex]: `data:image/jpeg;base64,${resultBase64}` }));
             setIsEditMode(false); setEditPrompt("");
             updateModelStatus('gemini-3-pro-image-preview', 'ok');
        }
    } catch (e: any) { 
        if (String(e.status) === "429") updateModelStatus('gemini-3-pro-image-preview', 'exhausted', 'Image Quota Hit');
    } finally { setIsProcessingEdit(false); }
  };

  const handleSaveSettings = () => { 
      setCustomImageKey(customKeyInput); 
      setCloudFunctionUrl(cloudUrlInput);
      setIsSettingsOpen(false); 
  };

  const [activePanelBase64, setActivePanelBase64] = useState<string>("");
  
  useEffect(() => {
    const updateContext = async () => {
        if (activePanelIndex >= 0 && panels.length > 0) {
            const current = editedPanels[activePanelIndex] || (imageSrc ? await cropImage(imageSrc, panels[activePanelIndex].box, 512) : "");
            setActivePanelBase64(current);
            new Audio('https://assets.mixkit.co/sfx/preview/mixkit-paper-slide-1530.mp3').play().catch(() => {});
        }
    };
    updateContext();
  }, [activePanelIndex, imageSrc, panels, editedPanels]);

  const playAudioSequence = (audios: (string | null)[], triggeringPanelIdx: number): Promise<void> => {
      return new Promise((resolve) => {
          if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 24000});
          const ctx = audioCtxRef.current;
          const startLoop = async () => {
              const playNext = async (index: number) => {
                  if (activePanelRef.current !== triggeringPanelIdx || index >= audios.length) { resolve(); return; }
                  const base64 = audios[index]; if (!base64) { playNext(index + 1); return; }
                  try {
                      const audioBuffer = await decodeAudioData(base64ToUint8Array(base64), ctx!, 24000);
                      if (activePanelRef.current !== triggeringPanelIdx) { resolve(); return; }
                      const source = ctx!.createBufferSource();
                      source.buffer = audioBuffer; source.connect(ctx!.destination);
                      source.onended = () => playNext(index + 1);
                      currentSourceRef.current = source; source.start();
                  } catch (e) { playNext(index + 1); }
              };
              playNext(0);
          };
          if (ctx.state === 'suspended') ctx.resume().then(startLoop); else startLoop();
      });
  };

  // ASYNC PIPELINE 1: Visuals
  const executeVisualsWithImage = async (idx: number, base64Image: string, current3DMode: boolean) => {
      if (activePanelRef.current !== idx) return;
      
      const ratio = getBestAspectRatio(panels[idx].box);
      const frameCount = 16; // Standardize on 4x4 grid (16 frames)
      
      setAnimationFrames(new Array(frameCount).fill(undefined)); 
      setCurrentFrameIndex(0); setIsAutoGenLoading(true); 
      setDebugRawGrid(null); setDebugSourceImage(base64Image); 

      try {
         const result = await generateAnimationFrames(base64Image.includes('base64,') ? base64Image.split('base64,')[1] : base64Image, (newFrame, frameIdx) => {
            if (activePanelRef.current === idx) {
                setAnimationFrames(prev => {
                    const next = [...prev];
                    next[frameIdx] = newFrame ? `data:image/jpeg;base64,${newFrame}` : null;
                    return next;
                });
                if (newFrame) updateModelStatus('gemini-3-pro-image-preview', 'ok');
            }
         }, current3DMode, ratio);

         if (activePanelRef.current === idx) {
             setDebugRawGrid(result.rawGrid);
         }
      } catch (e: any) { 
        const status = String(e.status || e.code || "");
        if (status === "429") updateModelStatus('gemini-3-pro-image-preview', 'exhausted', 'Image Quota Hit');
      } finally { if (activePanelRef.current === idx) setIsAutoGenLoading(false); }
  };

  // ASYNC PIPELINE 2: Audio
  const runAudioPipelineWithImage = async (idx: number, base64Image: string) => {
        const cacheKey = `p${currentPage}-i${idx}`;
        if (isMuted) { setIsNavLocked(false); return; }
        const imagePayload = base64Image.includes('base64,') ? base64Image.split('base64,')[1] : base64Image;
        if (audioCache[cacheKey]) {
            setQuotaSavedCount(prev => prev + 3); 
            await playAudioSequence(audioCache[cacheKey], idx);
            if (activePanelRef.current === idx) setIsNavLocked(false);
            return;
        }
        let analysis;
        try {
            analysis = analysisCache[cacheKey] || await analyzePanel(imagePayload); 
            if (activePanelRef.current !== idx) return;
            setAnalysisCache(prev => ({ ...prev, [cacheKey]: analysis }));
            updateModelStatus('gemini-3-flash-preview', 'ok');
        } catch (e: any) {
            const status = String(e.status || e.code || "");
            if (status === "429") updateModelStatus('gemini-3-flash-preview', 'exhausted', 'Analysis Quota Hit');
            if (activePanelRef.current === idx) setIsNavLocked(false);
            return;
        }
        try {
            const narratorPromise = generateNarratorVoice(analysis.narration || "");
            const dialoguePromises = generateDialogueVoice(analysis.dialogue || []);
            
            const [narratorAudio, ...dialogueAudios] = await Promise.all([narratorPromise, ...dialoguePromises]);
            if (activePanelRef.current !== idx) return;
            updateModelStatus('gemini-2.5-flash-preview-tts', 'ok');
            const fullSequence = [narratorAudio, ...dialogueAudios].filter(a => !!a);
            setAudioCache(prev => ({ ...prev, [cacheKey]: fullSequence }));
            if (activePanelRef.current === idx && fullSequence.length > 0) {
                await playAudioSequence(fullSequence, idx);
            }
            if (activePanelRef.current === idx) setIsNavLocked(false);
        } catch (e: any) { 
            const status = String(e.status || e.code || "");
            if (status === "429") updateModelStatus('gemini-2.5-flash-preview-tts', 'exhausted', 'TTS Quota Hit');
            if (activePanelRef.current === idx) setIsNavLocked(false); 
        }
  };

  const getBestAspectRatio = (box: BoundingBox): string => {
      const pageW = imageDimensions ? imageDimensions.width : 1000;
      const pageH = imageDimensions ? imageDimensions.height : 1000;
      
      const w = (box.xmax - box.xmin) * pageW;
      const h = (box.ymax - box.ymin) * pageH;
      const ratio = w / h;

      if (ratio > 0.85 && ratio < 1.25) return "1:1";

      const supported = [{ val: 1.0, str: "1:1" }, { val: 0.75, str: "3:4" }, { val: 1.33, str: "4:3" }, { val: 0.56, str: "9:16" }, { val: 1.77, str: "16:9" }];
      return supported.reduce((prev, curr) => Math.abs(curr.val - ratio) < Math.abs(prev.val - ratio) ? curr : prev).str;
  };

  const getPanelGeometry = (box: BoundingBox) => {
      const pageW = imageDimensions?.width || 0;
      const pageH = imageDimensions?.height || 0;
      const w = (box.xmax - box.xmin) * pageW;
      const h = (box.ymax - box.ymin) * pageH;
      const rawRatio = h > 0 ? w / h : 1;
      const snapped = getBestAspectRatio(box);
      const isSquare = snapped === "1:1"; 
      return { rawRatio, snapped, isSquare, w, h };
  };

  useEffect(() => {
    if (currentSourceRef.current) try { currentSourceRef.current.stop(); } catch(e){}
    setAnimationFrames([]);
    if (activePanelIndex === -1 || !imageSrc || panels.length <= 1) { 
        setIsNavLocked(false); 
        setIsAutoGenLoading(false); 
        return; 
    }
    setIsNavLocked(true);
    const currentIdx = activePanelIndex;
    (async () => {
        // Crop image (Synchronous dependency for both pipelines)
        const cropped = editedPanels[currentIdx] || await cropImage(imageSrc, panels[currentIdx].box, 512);
        
        // Guard clause for stale closure
        if (activePanelRef.current !== currentIdx) return;
        
        // SIMULTANEOUS EXECUTION (MAX SPEED)
        // We trigger both pipelines at the exact same time.
        // Retry logic in services/gemini.ts will handle 429 errors if they occur.
        executeVisualsWithImage(currentIdx, cropped, is3DMode);
        runAudioPipelineWithImage(currentIdx, cropped);

    })();
  }, [activePanelIndex, imageSrc, panels, editedPanels, isMuted]); 

  useEffect(() => {
    if (activePanelIndex === -1 || !imageSrc || panels.length <= 1) return;
    const currentIdx = activePanelIndex;
    (async () => {
        const cropped = editedPanels[currentIdx] || await cropImage(imageSrc, panels[currentIdx].box, 512);
        if (activePanelRef.current !== currentIdx) return;
        executeVisualsWithImage(currentIdx, cropped, is3DMode); 
    })();
  }, [is3DMode]);

  const downloadImage = (base64: string, filename: string) => {
      const link = document.createElement('a');
      link.href = base64.startsWith('data:') ? base64 : `data:image/jpeg;base64,${base64}`;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
  };

  return (
    <div className="h-[100dvh] w-full bg-[#0a0a0a] text-white flex flex-col overflow-hidden font-sans">
      <header className="h-16 shrink-0 border-b border-white/10 flex items-center justify-center px-6 bg-[#0a0a0a]/80 backdrop-blur-md z-40 relative">
        <div className="flex items-center gap-3 cursor-pointer absolute left-6" onClick={() => setMode(AppMode.LIBRARY)}>
            <div className="w-8 h-8 bg-gradient-to-tr from-pink-500 to-purple-600 rounded-lg flex items-center justify-center shadow-lg"><Sparkles className="text-white w-5 h-5 fill-current" /></div>
            <h1 className="text-xl font-bold tracking-tight comic-font select-none">THIS COMIC IS <span className="text-transparent bg-clip-text bg-gradient-to-r from-pink-500 to-purple-500">ALIVE</span></h1>
        </div>
        <div className="flex items-center gap-4 absolute right-6">
            <button onClick={handleSelectKey} className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all ${hasApiKey ? 'bg-green-500/10 text-green-400 border border-green-500/30' : 'bg-red-500/10 text-red-400 border border-red-500/30'}`}><ShieldCheck size={14} />{hasApiKey ? "Pro Active" : "Connect Pro Key"}</button>
            {mode === AppMode.READING && (
               <div className="flex items-center gap-6">
                  {totalPages > 0 && (
                    <div className="flex items-center gap-3 bg-white/5 rounded-full px-3 py-1.5 border border-white/5">
                        <button onClick={() => changePage(-1)} disabled={currentPage <= 1 || isNavLocked} className="p-1 hover:text-pink-500 disabled:opacity-20"><ChevronLeft size={16} /></button>
                        <span className="text-xs font-bold text-gray-300 min-w-[60px] text-center uppercase tracking-widest">PAGE {currentPage} / {totalPages}</span>
                        <button onClick={() => changePage(1)} disabled={currentPage >= totalPages || isNavLocked} className="p-1 hover:text-pink-500 disabled:opacity-20"><ChevronRight size={16} /></button>
                    </div>
                  )}
                  <button onClick={() => setMode(AppMode.LIBRARY)} className="text-xs font-medium text-gray-400 hover:text-white flex items-center gap-2"><ChevronLeft size={14} />LIBRARY</button>
               </div>
            )}
            <button onClick={() => setIsDebugMode(!isDebugMode)} className={`p-2 rounded-lg ${isDebugMode ? 'text-green-400 bg-green-500/10' : 'text-gray-400 hover:text-white'}`}><Bug size={20} /></button>
            <button onClick={() => setIsSettingsOpen(true)} className="text-gray-400 hover:text-white p-2 rounded-lg"><Settings size={20} /></button>
        </div>
      </header>

      {isDebugMode && (
        <div className="fixed top-24 left-6 z-[100] bg-black/95 border border-green-500/50 rounded-lg p-4 font-mono text-xs w-72 shadow-2xl animate-in slide-in-from-left-4 overflow-y-auto max-h-[80vh]">
            <h4 className="text-green-400 font-bold mb-3 flex items-center gap-2 tracking-wider border-b border-green-500/20 pb-2 uppercase"><Activity size={14} /> SYSTEM MONITOR</h4>
            <div className="space-y-3 mb-4">
                {(Object.entries(modelStatus) as [string, { status: 'ok' | 'error' | 'exhausted', msg?: string }][]).map(([name, data]) => (
                    <div key={name} className="flex flex-col gap-1">
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="text-gray-400 uppercase truncate w-32">{name.split('-')[1]} {name.includes('tts') ? 'TTS' : name.includes('image') ? 'IMG' : 'TXT'}</span>
                            {data.status === 'ok' ? <CheckCircle2 size={10} className="text-green-500" /> : <AlertTriangle size={10} className="text-red-500 animate-pulse" />}
                        </div>
                        {data.status !== 'ok' && <div className="text-[8px] text-red-400 bg-red-500/10 px-1 rounded uppercase">{data.msg || 'Error'}</div>}
                    </div>
                ))}
            </div>
            
            <div className="space-y-1.5 mb-4 text-gray-400 border-t border-green-500/20 pt-2 text-[9px]">
                <div className="flex justify-between"><span>Quota Saved:</span><span className="text-yellow-400 font-bold">{quotaSavedCount} REQS</span></div>
                <div className="flex justify-between"><span>Anim Status:</span><span className={isAutoGenLoading ? "text-yellow-400 animate-pulse" : "text-gray-500"}>{isAutoGenLoading ? "GENERATING..." : "IDLE"}</span></div>
            </div>

            <div className="mb-4 border-t border-green-500/20 pt-2 flex flex-col gap-2">
                <h5 className="text-[10px] text-green-400 font-bold uppercase flex items-center gap-1"><LayoutGrid size={10} /> Grid Debug (4x4)</h5>
                <button 
                    onClick={() => setIsInspectorOpen(true)}
                    className="w-full flex items-center justify-center gap-2 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 py-1.5 px-2 rounded border border-blue-500/30 transition-colors text-[10px] uppercase font-bold"
                >
                    <Eye size={12} /> Visual Inspector
                </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
                {animationFrames.map((frame, i) => {
                    const state = frame === undefined ? 'waiting' : frame === null ? 'error' : 'ok';
                    return (
                        <div 
                            key={i} 
                            onClick={() => frame && downloadImage(frame, `frame_${i+1}.jpg`)}
                            className={`h-8 flex items-center justify-center rounded border transition-all cursor-pointer ${
                                state === 'ok' ? 'bg-green-500/20 border-green-500 text-green-400 shadow-[0_0_8px_rgba(34,197,94,0.3)]' :
                                state === 'error' ? 'bg-red-500/20 border-red-500 text-red-400 cursor-not-allowed' : 'bg-gray-800 border-gray-700 text-gray-600 cursor-wait'
                            } ${i === currentFrameIndex && state === 'ok' ? 'ring-2 ring-white z-10' : ''}`}
                        >
                            <span className="text-[9px]">V{i+1}</span>
                        </div>
                    );
                })}
            </div>
        </div>
      )}

      <AnimatePresence>
        {isInspectorOpen && (
            <div className="fixed inset-0 z-[200] bg-black/95 backdrop-blur-xl flex flex-col p-8 overflow-y-auto">
                <div className="flex justify-between items-center mb-8 border-b border-white/10 pb-4">
                    <h2 className="text-2xl font-bold comic-font text-pink-500 flex items-center gap-3">
                        <LayoutGrid /> SYSTEM VISUAL INSPECTOR (4x4 GRID)
                    </h2>
                    <button onClick={() => setIsInspectorOpen(false)} className="p-2 hover:bg-white/10 rounded-full transition-colors">
                        <X size={32} className="text-gray-400" />
                    </button>
                </div>
                
                <div className="grid grid-cols-1 xl:grid-cols-4 gap-8">
                    {/* Stage 1: Input Image */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-xs font-bold uppercase tracking-widest text-blue-400 flex items-center gap-2"><ArrowRight size={14} /> 1. Input Image</h3>
                        </div>
                        {debugSourceImage ? (
                            <div className="space-y-2">
                                {/* GEOMETRY DIAGNOSTICS */}
                                {activePanelIndex !== -1 && (() => {
                                    const geo = getPanelGeometry(panels[activePanelIndex].box);
                                    return (
                                        <div className={`p-2 rounded border border-opacity-30 ${geo.isSquare ? 'bg-green-500/10 border-green-500' : 'bg-yellow-500/10 border-yellow-500'}`}>
                                            <div className="flex items-center gap-2 mb-1">
                                                <Scaling size={12} className={geo.isSquare ? 'text-green-400' : 'text-yellow-400'} />
                                                <span className={`text-[10px] font-bold uppercase ${geo.isSquare ? 'text-green-400' : 'text-yellow-400'}`}>
                                                    Classified: {geo.isSquare ? "SQUARE" : "RECTANGLE"}
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[9px] text-gray-400 font-mono">
                                                <div>Canvas Dims:</div><div className="text-white">{Math.round(geo.w)}px x {Math.round(geo.h)}px</div>
                                                <div>Raw Ratio:</div><div className="text-white">{geo.rawRatio.toFixed(3)}</div>
                                                <div>Target:</div><div className="text-white">{geo.snapped}</div>
                                            </div>
                                        </div>
                                    );
                                })()}
                                <img src={debugSourceImage.startsWith('data:') ? debugSourceImage : `data:image/jpeg;base64,${debugSourceImage}`} className="w-full border-2 border-blue-500/30 rounded-lg shadow-xl" />
                                <p className="text-[10px] text-gray-400 italic">This is exactly what the app crops and sends to Gemini. Is it already zoomed in?</p>
                            </div>
                        ) : (
                            <div className="aspect-square bg-gray-900 border border-dashed border-gray-700 rounded-lg flex items-center justify-center text-gray-500 text-xs">Waiting for generation...</div>
                        )}
                    </div>

                    {/* Stage 2: Raw AI Output */}
                    <div className="xl:col-span-2 space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-xs font-bold uppercase tracking-widest text-green-400 flex items-center gap-2"><ArrowRight size={14} /> 2. Raw AI Response (4x4 Grid)</h3>
                            {debugRawGrid && <button onClick={() => downloadImage(debugRawGrid, 'raw_grid.jpg')} className="text-[10px] text-blue-400 hover:underline flex items-center gap-1"><Download size={10} /> Download</button>}
                        </div>
                        {debugRawGrid ? (
                            <div className="space-y-2">
                                <img src={`data:image/jpeg;base64,${debugRawGrid}`} className="w-full border-2 border-green-500/30 rounded-lg shadow-2xl h-auto" />
                            </div>
                        ) : (
                            <div className="aspect-video bg-gray-900 border border-dashed border-gray-700 rounded-lg flex items-center justify-center text-gray-500 text-xs">Waiting for AI to respond...</div>
                        )}
                    </div>

                    {/* Stage 3: Extracted Frames */}
                    <div className="space-y-4">
                        <h3 className="text-xs font-bold uppercase tracking-widest text-pink-400 flex items-center gap-2"><ArrowRight size={14} /> 3. Extracted Frames (16)</h3>
                        <div className="grid grid-cols-4 gap-2">
                            {animationFrames.map((frame, i) => (
                                <div key={i} className="relative group">
                                    <div className="absolute top-1 left-1 z-10 bg-black/70 text-white text-[8px] font-bold px-1 rounded">V{i+1}</div>
                                    {frame ? (
                                        <div className="space-y-1">
                                            <img src={frame} className="w-full border border-white/10 rounded group-hover:border-pink-500 transition-colors h-auto" />
                                        </div>
                                    ) : (
                                        <div className="aspect-square bg-gray-900 border border-white/5 rounded flex items-center justify-center text-[8px] text-gray-700">Empty</div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
          {isSettingsOpen && (
              <div className="absolute inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                  <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-6">
                      <div className="flex justify-between items-center mb-6"><h2 className="text-xl font-bold flex items-center gap-2"><Settings className="text-pink-500" />Settings</h2><button onClick={() => setIsSettingsOpen(false)} className="text-gray-500"><X size={20} /></button></div>
                      <div className="space-y-4">
                          <div>
                              <label className="block text-xs uppercase font-bold text-gray-500 mb-2">Custom Image API Key</label>
                              <div className="relative flex gap-2">
                                  <div className="relative flex-1">
                                      <Key className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                                      <input type="password" value={customKeyInput} onChange={(e) => setCustomKeyInput(e.target.value)} placeholder="API Key..." className="w-full bg-black/50 border border-gray-700 rounded-lg py-3 pl-10 pr-4 text-sm text-white focus:border-pink-500 outline-none" />
                                  </div>
                                  <button onClick={() => { clearCustomImageKey(); setCustomKeyInput(""); }} className="p-3 bg-red-500/10 text-red-500 hover:bg-red-500/20 rounded-lg transition-colors"><Trash2 size={20} /></button>
                              </div>
                          </div>
                          <div>
                              <label className="block text-xs uppercase font-bold text-gray-500 mb-2">Cloud Function URL (For Library)</label>
                              <div className="relative flex gap-2">
                                  <div className="relative flex-1">
                                      <Cloud className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                                      <input type="text" value={cloudUrlInput} onChange={(e) => setCloudUrlInput(e.target.value)} placeholder="https://..." className="w-full bg-black/50 border border-gray-700 rounded-lg py-3 pl-10 pr-4 text-sm text-white focus:border-pink-500 outline-none" />
                                  </div>
                              </div>
                              <p className="text-[10px] text-gray-500 mt-1">Deploy the provided Cloud Function code and paste the URL here to enable your own cloud library.</p>
                          </div>
                      </div>
                      <div className="mt-8 flex justify-end gap-3"><button onClick={() => setIsSettingsOpen(false)} className="px-4 py-2 text-sm text-gray-400">Cancel</button><button onClick={handleSaveSettings} className="px-4 py-2 bg-pink-600 text-white text-sm font-bold rounded-lg flex items-center gap-2"><Save size={16} />Save</button></div>
                  </motion.div>
              </div>
          )}
      </AnimatePresence>

      <main className="flex-1 relative flex items-center justify-center bg-[#050505] overflow-y-auto group">
        <div className="absolute inset-0 bg-gradient-to-b from-[#1a1a1a] to-black opacity-50" />
        {isLoading && (
            <div className="absolute inset-0 z-50 bg-black/80 flex flex-col items-center justify-center gap-6"><div className="relative"><div className="w-16 h-16 border-4 border-pink-500/30 border-t-pink-500 rounded-full animate-spin"></div><div className="absolute inset-0 flex items-center justify-center"><Sparkles size={20} className="text-pink-500 animate-pulse" /></div></div><p className="text-xl comic-font tracking-wide text-gray-200 uppercase">{loadingMessage}</p></div>
        )}
        {mode === AppMode.LIBRARY && !isLoading && <div className="w-full h-full relative z-10"><LibraryView onSelect={handleLibrarySelect} onUploadLocal={handleLocalUpload} /></div>}
        {mode === AppMode.READING && imageSrc && (
            <div className="relative w-full h-full flex items-center justify-center p-4">
                <div className="relative" style={{ transform: `scale(${zoom})`, maxHeight: 'calc(100vh - 140px)', display: 'flex', justifyContent: 'center' }}>
                    <div className="relative w-fit mx-auto transition-all" style={{ perspective: '1200px', transformStyle: 'preserve-3d' }}>
                        <img src={imageSrc} alt="Comic" className="max-h-[calc(100vh-140px)] select-none shadow-2xl" />
                        <div className={`absolute inset-0 bg-black/70 transition-opacity z-10 ${is3DMode && activePanelIndex !== -1 ? 'opacity-100' : 'opacity-0'}`} />
                        {panels.map((panel, idx) => {
                            const isActive = idx === activePanelIndex;
                            const editedImage = editedPanels[idx];
                            const boxW = panel.box.xmax - panel.box.xmin, boxH = panel.box.ymax - panel.box.ymin;
                            const currentFrame = (animationFrames.length > 0 && typeof animationFrames[currentFrameIndex] === 'string') ? (animationFrames[currentFrameIndex] as string) : null;
                            return (
                                <motion.div key={panel.id} className={`absolute cursor-pointer ${isActive ? 'z-20' : 'z-10 hover:bg-white/5'}`} style={{ top: `${panel.box.ymin * 100}%`, left: `${panel.box.xmin * 100}%`, width: `${boxW * 100}%`, height: `${boxH * 100}%`, transformStyle: "preserve-3d" }} animate={isActive && is3DMode ? { rotateX: [0, 8, -8, 0], rotateY: [0, -5, 5, 0], z: 150, scale: 1.25 } : { rotateX: 0, rotateY: 0, z: 0, scale: 1 }} transition={{ rotateX: { duration: 6, repeat: Infinity, ease: "easeInOut" }, rotateY: { duration: 7, repeat: Infinity, ease: "easeInOut" }, z: { duration: 0.5 }, scale: { duration: 0.5 } }} onClick={() => !isNavLocked && setActivePanelIndex(idx)}>
                                    {isActive && (
                                        <div className={`relative w-full h-full overflow-hidden border-2 border-pink-500 ${is3DMode ? 'shadow-[0_40px_60px_-15px_rgba(0,0,0,0.8)]' : ''}`}>
                                            {editedImage ? <img src={editedImage} className="absolute inset-0 w-full h-full object-cover z-10" style={{ opacity: currentFrame ? 0 : 1 }} /> : <div className="absolute inset-0 w-full h-full overflow-hidden" style={{ opacity: currentFrame ? 0 : 1 }}><img src={imageSrc} className="max-w-none absolute" style={{ width: `${100 / boxW}%`, height: `${100 / boxH}%`, left: `${-(panel.box.xmin / boxW) * 100}%`, top: `${-(panel.box.ymin / boxH) * 100}%` }} /></div>}
                                            <AnimatePresence>{currentFrame && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }} className="absolute inset-0 w-full h-full z-20 bg-black"><motion.img src={currentFrame} animate={{ scale: [1.0, 1.1], x: [0, 5, -5, 0] }} transition={{ scale: { duration: 10, ease: "linear" }, x: { duration: 8, repeat: Infinity } }} className="absolute inset-0 w-full h-full object-fill" style={{ filter: is3DMode ? 'none' : 'url(#living-comic-filter)' }} /></motion.div>}</AnimatePresence>
                                        </div>
                                    )}
                                </motion.div>
                            );
                        })}
                    </div>
                </div>
                <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 flex justify-between pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={() => handlePanelChange('prev')} className="pointer-events-auto w-12 h-12 rounded-full bg-black/50 border border-white/10 flex items-center justify-center text-white backdrop-blur-sm transition-transform hover:scale-110 active:scale-95" disabled={(activePanelIndex <= 0 && (!pdfDoc || currentPage <= 1)) || isNavLocked}><ChevronLeft /></button>
                        <button onClick={() => handlePanelChange('next')} className="pointer-events-auto w-12 h-12 rounded-full bg-black/50 border border-white/10 flex items-center justify-center text-white backdrop-blur-sm transition-transform hover:scale-110 active:scale-95" disabled={(activePanelIndex >= panels.length - 1 && (!pdfDoc || currentPage >= totalPages)) || isNavLocked}><ChevronRight /></button>
                </div>
            </div>
        )}
      </main>

      {mode === AppMode.READING && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-3 w-full max-w-2xl px-4 pointer-events-none">
            <AnimatePresence>{isEditMode && <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="bg-[#1a1a1a]/95 border border-gray-700 p-2 rounded-2xl flex items-center gap-2 pointer-events-auto w-full mb-2"><input value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} placeholder="Magic edit prompt..." className="bg-black/50 text-sm px-3 py-2 rounded-xl flex-1 text-white border border-gray-700 outline-none focus:border-pink-500 transition-colors" autoFocus /><button onClick={handleEditImage} disabled={isProcessingEdit || !editPrompt.trim()} className="bg-pink-600 px-4 py-2 rounded-xl text-white text-sm font-bold disabled:opacity-50 flex items-center gap-2 transition-colors hover:bg-pink-500">{isProcessingEdit ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}{isProcessingEdit ? "Working" : "Edit"}</button><button onClick={() => setIsEditMode(false)} className="p-2 text-gray-400 hover:text-white transition-colors"><X size={18} /></button></motion.div>}</AnimatePresence>
            <div className="glass px-2 py-2 rounded-3xl border border-white/10 shadow-2xl flex items-center gap-1 pointer-events-auto bg-black/60 backdrop-blur-xl">
                <DockItem icon={<Mic size={20} />} label="Companion" isActive={isChatOpen} onClick={() => setIsChatOpen(!isChatOpen)} activeColor="bg-green-500/20 text-green-400" />
                <div className="w-px h-8 bg-white/10 mx-1"></div>
                <DockItem icon={isMuted ? <VolumeX size={20} /> : <Volume2 size={20} />} label={isMuted ? "Muted" : "Sound"} isActive={!isMuted} onClick={() => setIsMuted(!isMuted)} activeColor="bg-yellow-500/20 text-yellow-400" />
                <div className="w-px h-8 bg-white/10 mx-1"></div>
                <DockItem icon={<Edit2 size={20} />} label="Edit" isActive={isEditMode} onClick={() => setIsEditMode(!isEditMode)} activeColor="bg-blue-500/20 text-blue-400" />
                <div className="w-px h-8 bg-white/10 mx-1"></div>
                <DockItem icon={<Box size={20} />} label="3D Mode" isActive={is3DMode} onClick={() => setIs3DMode(!is3DMode)} activeColor="bg-purple-500/20 text-purple-400 border border-purple-500/50" />
                <div className="w-px h-8 bg-white/10 mx-1"></div>
                <DockItem icon={<RotateCcw size={18} />} label="Reset" onClick={() => setZoom(1)} />
            </div>
        </div>
      )}
      <LiveChat isOpen={isChatOpen} onClose={() => setIsChatOpen(false)} contextImage={activePanelBase64} />
    </div>
  );
}

const DockItem = ({ icon, label, onClick, isActive = false, activeColor = "" }: any) => (
    <button onClick={onClick} className={`relative group flex flex-col items-center justify-center w-16 h-14 rounded-2xl transition-all ${isActive ? activeColor : 'text-gray-400 hover:text-white hover:bg-white/5'}`}>
        <div className={`mb-1 group-hover:scale-110 ${isActive ? 'scale-110' : ''}`}>{icon}</div>
        <span className="text-[9px] font-bold tracking-widest opacity-60 group-hover:opacity-100 uppercase">{label}</span>
        {isActive && <span className="absolute bottom-1 w-1 h-1 rounded-full bg-current"></span>}
    </button>
);

export default App;
