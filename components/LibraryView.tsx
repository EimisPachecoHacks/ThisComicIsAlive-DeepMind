
import React, { useEffect, useState } from 'react';
import { Upload, FileText, Image as ImageIcon, Cloud, Loader2, RefreshCw, HardDrive, Trash2, AlertTriangle } from 'lucide-react';
import { fetchLibrary, uploadToLibrary, deleteFromLibrary, getCloudFunctionUrl } from '../services/storage';
import { LibraryItem } from '../types';
import { motion } from 'framer-motion';

interface LibraryViewProps {
  onSelect: (url: string, type: string) => void;
  onUploadLocal: (file: File) => void; // Fallback if no cloud or for immediate reading
}

export const LibraryView: React.FC<LibraryViewProps> = ({ onSelect, onUploadLocal }) => {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasCloudConfig = !!getCloudFunctionUrl();

  const loadLibrary = async () => {
    if (!hasCloudConfig) return;
    setIsLoading(true);
    setError(null);
    try {
      const files = await fetchLibrary();
      // Sort by date updated descending
      files.sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime());
      setItems(files);
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Failed to load library");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (hasCloudConfig) {
      loadLibrary();
    }
  }, [hasCloudConfig]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Immediate local read (Optimistic)
    onUploadLocal(file);

    // Background Cloud Upload
    if (hasCloudConfig) {
      setIsUploading(true);
      try {
        await uploadToLibrary(file);
        await loadLibrary(); // Refresh list
      } catch (err) {
        console.error("Upload to cloud failed", err);
        // We don't block the user from reading, just show error toast ideally
      } finally {
        setIsUploading(false);
      }
    }
  };

  const handleDelete = async (e: React.MouseEvent, item: LibraryItem) => {
      e.stopPropagation();
      e.preventDefault();
      
      // Sandbox-safe confirmation: Click twice to delete
      if (confirmingId !== item.name) {
          setConfirmingId(item.name);
          // Auto-reset confirmation after 3 seconds
          setTimeout(() => {
              setConfirmingId(prev => prev === item.name ? null : prev);
          }, 3000);
          return;
      }
      
      setConfirmingId(null);
      setDeletingId(item.name);
      try {
          await deleteFromLibrary(item.name);
          setItems(prev => prev.filter(i => i.name !== item.name));
      } catch (err: any) {
          console.error("Delete failed", err);
          // Fallback to console error if alert is blocked, though alert usually works better than confirm
          console.log("Failed to delete comic: " + err.message);
          setError("Failed to delete: " + err.message);
      } finally {
          setDeletingId(null);
      }
  };

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-6 py-8 animate-in fade-in duration-500">
      
      <div className="flex flex-col items-center mb-10 text-center space-y-4">
        <h2 className="text-4xl font-bold comic-font tracking-wider text-transparent bg-clip-text bg-gradient-to-r from-pink-500 to-purple-500">
          COMIC LIBRARY
        </h2>
        <p className="text-gray-400 max-w-md">
          Select a comic from your cloud collection or upload a new one to start the immersive experience.
        </p>
      </div>

      {/* Upload Area */}
      <div className="mb-12">
        <label className="relative block group cursor-pointer">
          <input 
            type="file" 
            accept="image/*,application/pdf" 
            onChange={handleFileSelect}
            className="absolute inset-0 opacity-0 cursor-pointer z-10"
          />
          <div className="border-2 border-dashed border-gray-700 rounded-2xl p-10 flex flex-col items-center justify-center bg-gray-900/50 hover:bg-gray-800/50 hover:border-pink-500 transition-all duration-300 group-hover:shadow-[0_0_30px_rgba(236,72,153,0.1)]">
             <div className="w-16 h-16 bg-gray-800 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
               {isUploading ? <Loader2 className="animate-spin text-pink-500" size={32} /> : <Upload className="text-pink-500" size={32} />}
             </div>
             <h3 className="text-xl font-bold text-white mb-2">Upload New Comic</h3>
             <p className="text-sm text-gray-500">
                {isUploading ? "Uploading to Cloud..." : "Drag & drop or click to browse (PDF/Images)"}
             </p>
             {hasCloudConfig && !isUploading && (
                <div className="mt-4 flex items-center gap-2 text-xs text-green-400 bg-green-500/10 px-3 py-1 rounded-full">
                   <Cloud size={12} />
                   Auto-sync to Cloud enabled
                </div>
             )}
          </div>
        </label>
      </div>

      {/* Library Grid */}
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-xl font-bold text-white flex items-center gap-2">
           <Cloud size={20} className="text-purple-400" />
           Cloud Collection
        </h3>
        {hasCloudConfig && (
            <button 
                onClick={loadLibrary} 
                disabled={isLoading}
                className="p-2 hover:bg-white/10 rounded-full transition-colors"
            >
                <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} />
            </button>
        )}
      </div>

      {!hasCloudConfig ? (
        <div className="bg-gray-800/40 border border-gray-700 rounded-2xl p-6 flex items-start gap-4 backdrop-blur-sm">
            <div className="p-3 bg-gray-700/50 rounded-xl">
                <HardDrive className="text-gray-400" size={24} />
            </div>
            <div>
                <h4 className="font-bold text-white mb-1">Local Session Mode</h4>
                <p className="text-sm text-gray-400 mb-3 leading-relaxed">
                    You are using the app in local mode. Uploaded comics are stored in your browser's memory and will be cleared when you refresh. 
                </p>
                <p className="text-xs text-gray-500">
                    To enable automatic cloud storage, deploy the Cloud Function and add the URL in Settings.
                </p>
            </div>
        </div>
      ) : error ? (
        <div className="text-center py-10 text-red-400">
            <p>{error}</p>
            <button onClick={loadLibrary} className="mt-4 text-sm underline hover:text-white">Try Again</button>
        </div>
      ) : items.length === 0 && !isLoading ? (
        <div className="text-center py-10 text-gray-600 border border-gray-800 rounded-xl border-dashed">
            No comics found in cloud storage. Upload one above!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((item) => (
                <motion.div
                    key={item.name}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="relative group w-full"
                >
                    <button
                        onClick={() => onSelect(item.url, item.contentType)}
                        className="flex items-center gap-4 p-4 bg-gray-900 border border-gray-800 rounded-xl hover:bg-gray-800 hover:border-purple-500/50 transition-all text-left w-full relative z-0"
                    >
                        <div className="w-12 h-12 bg-gray-800 rounded-lg flex items-center justify-center shrink-0 group-hover:bg-purple-500/20 group-hover:text-purple-400 transition-colors">
                            {item.contentType.includes('pdf') ? <FileText size={24} /> : <ImageIcon size={24} />}
                        </div>
                        <div className="overflow-hidden flex-1">
                            <h4 className="font-bold text-white truncate text-sm mb-1">{item.name}</h4>
                            <div className="flex items-center gap-3 text-xs text-gray-500">
                                <span>{formatSize(item.size)}</span>
                                <span>•</span>
                                <span>{new Date(item.updated).toLocaleDateString()}</span>
                            </div>
                        </div>
                    </button>
                    <button 
                        onClick={(e) => handleDelete(e, item)}
                        disabled={deletingId === item.name}
                        className={`absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-lg transition-all z-10 shadow-lg flex items-center gap-2 ${
                            confirmingId === item.name 
                            ? 'bg-red-600 text-white opacity-100 shadow-red-900/20' 
                            : 'bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white opacity-60 hover:opacity-100'
                        }`}
                        title={confirmingId === item.name ? "Click again to confirm" : "Delete from Library"}
                        aria-label="Delete"
                    >
                        {deletingId === item.name ? (
                            <Loader2 size={16} className="animate-spin" />
                        ) : confirmingId === item.name ? (
                            <>
                                <span className="text-[10px] font-bold">SURE?</span>
                                <Trash2 size={16} />
                            </>
                        ) : (
                            <Trash2 size={16} />
                        )}
                    </button>
                </motion.div>
            ))}
        </div>
      )}
    </div>
  );
};
