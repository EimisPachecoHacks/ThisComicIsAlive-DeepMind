
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { X, Activity, Power, PowerOff } from 'lucide-react';
import { createPcmBlob, decodeAudioData, base64ToUint8Array } from '../services/audioUtils';

interface LiveChatProps {
  isOpen: boolean;
  onClose: () => void;
  contextImage?: string; 
}

const LiveChat: React.FC<LiveChatProps> = ({ isOpen, onClose, contextImage }) => {
  const [isConnected, setIsConnected] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isAIThinking, setIsAIThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isManuallyDisconnected, setIsManuallyDisconnected] = useState(false);

  const inputContextRef = useRef<AudioContext | null>(null);
  const outputContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const currentSessionRef = useRef<any>(null);
  const nextStartTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const initAudio = async () => {
    try {
      // Create new contexts only if they don't exist or are closed
      if (!inputContextRef.current || inputContextRef.current.state === 'closed') {
        inputContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      }
      if (!outputContextRef.current || outputContextRef.current.state === 'closed') {
        outputContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      }
      
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      return true;
    } catch (err) {
      setError("Could not access microphone.");
      return false;
    }
  };

  const connectToGemini = useCallback(async () => {
    const API_KEY = process.env.API_KEY;
    if (!API_KEY) {
        setError("API Key missing. Click 'Connect Pro Key'.");
        return;
    }
    const initialized = await initAudio();
    if (!initialized) return;

    setIsManuallyDisconnected(false);

    try {
        const ai = new GoogleGenAI({ apiKey: API_KEY });
        const sessionPromise = ai.live.connect({
          model: 'gemini-2.5-flash-native-audio-preview-12-2025',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
            },
            systemInstruction: `You are an enthusiastic comic companion. React to scenes and plot dramas.`,
          },
          callbacks: {
            onopen: async () => {
              setIsConnected(true);
              setIsAIThinking(false);
              if (inputContextRef.current && streamRef.current) {
                 const ctx = inputContextRef.current;
                 const source = ctx.createMediaStreamSource(streamRef.current);
                 const processor = ctx.createScriptProcessor(4096, 1, 1);
                 processor.onaudioprocess = (e) => {
                    const inputData = e.inputBuffer.getChannelData(0);
                    const vol = inputData.reduce((acc, v) => acc + Math.abs(v), 0) / inputData.length;
                    setIsSpeaking(vol > 0.01);
                    sessionPromise.then(session => {
                        if (session) session.sendRealtimeInput({ media: createPcmBlob(inputData) });
                    }).catch(() => {});
                 };
                 source.connect(processor);
                 processor.connect(ctx.destination);
                 sourceRef.current = source; processorRef.current = processor;
              }
              if (contextImage) {
                const base64Data = contextImage.includes('base64,') ? contextImage.split('base64,')[1] : contextImage;
                sessionPromise.then(session => session.sendRealtimeInput({ media: { mimeType: 'image/jpeg', data: base64Data } })).catch(() => {});
              }
            },
            onmessage: async (msg: LiveServerMessage) => {
                const base64Audio = msg.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                if (base64Audio && outputContextRef.current && outputContextRef.current.state !== 'closed') {
                    setIsAIThinking(true);
                    const ctx = outputContextRef.current;
                    nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
                    try {
                        const audioBuffer = await decodeAudioData(base64ToUint8Array(base64Audio), ctx);
                        const source = ctx.createBufferSource();
                        source.buffer = audioBuffer; 
                        source.connect(ctx.destination);
                        source.addEventListener('ended', () => {
                            audioSourcesRef.current.delete(source);
                            if (audioSourcesRef.current.size === 0) setIsAIThinking(false);
                        });
                        source.start(nextStartTimeRef.current);
                        nextStartTimeRef.current += audioBuffer.duration;
                        audioSourcesRef.current.add(source);
                    } catch (e) { }
                }
                if (msg.serverContent?.interrupted) {
                    audioSourcesRef.current.forEach(s => {
                        try { s.stop(); } catch(e) {}
                    });
                    audioSourcesRef.current.clear();
                    nextStartTimeRef.current = 0; 
                    setIsAIThinking(false);
                }
            },
            onclose: () => setIsConnected(false),
            onerror: () => { setError("Connection error."); setIsConnected(false); }
          }
        });
        sessionPromise.then(s => currentSessionRef.current = s).catch(() => {});
        setError(null);
    } catch (e) { setError(`Failed to connect.`); setIsConnected(false); }
  }, [contextImage]);

  useEffect(() => {
    if (isConnected && contextImage && currentSessionRef.current) {
        const base64Data = contextImage.includes('base64,') ? contextImage.split('base64,')[1] : contextImage;
        try {
            currentSessionRef.current.sendRealtimeInput({ media: { mimeType: 'image/jpeg', data: base64Data } });
        } catch (e) {}
    }
  }, [contextImage, isConnected]);

  const disconnect = useCallback(() => {
    // 1. Stop Media Tracks
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    
    // 2. Disconnect Nodes
    if (processorRef.current) {
      try { processorRef.current.disconnect(); } catch(e) {}
      processorRef.current = null;
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect(); } catch(e) {}
      sourceRef.current = null;
    }

    // 3. Stop Active Sources
    audioSourcesRef.current.forEach(s => {
      try { s.stop(); } catch(e) {}
    });
    audioSourcesRef.current.clear();

    // 4. Safely Close AudioContexts
    if (inputContextRef.current && inputContextRef.current.state !== 'closed') {
      inputContextRef.current.close().catch(err => console.debug("Input context close fail:", err));
      inputContextRef.current = null;
    }
    if (outputContextRef.current && outputContextRef.current.state !== 'closed') {
      outputContextRef.current.close().catch(err => console.debug("Output context close fail:", err));
      outputContextRef.current = null;
    }

    // 5. Close Gemini Session
    if (currentSessionRef.current) {
      try { currentSessionRef.current.close(); } catch(e) {}
      currentSessionRef.current = null;
    }

    setIsConnected(false); 
    setIsSpeaking(false); 
    setIsAIThinking(false);
    nextStartTimeRef.current = 0;
  }, []);

  const handleManualDisconnect = () => {
      disconnect();
      setIsManuallyDisconnected(true);
  };

  useEffect(() => {
    if (isOpen && !isConnected && !isManuallyDisconnected) {
        connectToGemini();
    } else if (!isOpen && isConnected) {
        disconnect();
        setIsManuallyDisconnected(false);
    }
    return () => {
        // Only run disconnect on unmount or specific state changes
        // The condition inside useEffect handles the modal closing
    };
  }, [isOpen, isConnected, isManuallyDisconnected, connectToGemini, disconnect]);

  // Clean up on true component unmount
  useEffect(() => {
      return () => disconnect();
  }, [disconnect]);

  if (!isOpen) return null;

  return (
    <div className="fixed bottom-24 right-6 w-80 bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl p-4 z-50 flex flex-col gap-4">
        <div className="flex justify-between items-center border-b border-gray-700 pb-2">
            <h3 className="text-white font-bold flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></span>
                Companion
            </h3>
            <div className="flex items-center gap-2">
                {isConnected ? (
                    <button onClick={handleManualDisconnect} className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors" title="Disconnect Session"><PowerOff size={16} /></button>
                ) : (
                    <button onClick={connectToGemini} className="p-1.5 text-green-400 hover:bg-green-500/10 rounded-lg transition-colors" title="Reconnect Session"><Power size={16} /></button>
                )}
                <button onClick={onClose} className="text-gray-400 hover:text-white p-1.5 hover:bg-white/10 rounded-lg transition-colors"><X size={18} /></button>
            </div>
        </div>
        {error ? <div className="text-red-400 text-sm text-center py-2">{error}</div> : (
            <div className="flex flex-col items-center justify-center py-6 gap-4">
                 <div className={`relative w-16 h-16 rounded-full flex items-center justify-center transition-all ${isAIThinking ? 'bg-purple-600 shadow-[0_0_20px_rgba(147,51,234,0.5)]' : isConnected ? 'bg-gray-800' : 'bg-red-900/20'}`}>
                    {isAIThinking ? <Activity className="text-white w-8 h-8 animate-bounce" /> : <div className={`w-8 h-8 rounded-full ${isConnected ? 'bg-gray-600' : 'bg-red-500/20'}`} />}
                 </div>
                 <p className="text-gray-400 text-xs text-center uppercase tracking-widest">
                    {!isConnected ? 'Disconnected' : isAIThinking ? 'Speaking...' : isSpeaking ? 'Listening...' : 'Active'}
                 </p>
                 <div className="flex gap-1 h-4 items-end justify-center">
                    {[1,2,3,4,5].map(i => (
                        <div key={i} className={`w-1 bg-green-500 rounded-full transition-all ${isSpeaking && isConnected ? 'animate-[bounce_0.5s_infinite]' : 'h-1 opacity-20'}`} style={{ height: isSpeaking && isConnected ? `${Math.max(20, Math.random() * 100)}%` : '4px', animationDelay: `${i * 0.05}s` }} />
                    ))}
                 </div>
            </div>
        )}
        <div className="text-[10px] text-gray-500 text-center">{isConnected ? "Microphone active. Speak naturally." : "Session inactive. Click Power icon to start."}</div>
    </div>
  );
};

export default LiveChat;
