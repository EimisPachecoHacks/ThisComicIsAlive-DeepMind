
import { LibraryItem } from "../types";

const DEFAULT_CLOUD_URL = "https://this-comic-is-alive-library-1029088394145.europe-west1.run.app";

let customCloudUrl = "";
if (typeof window !== "undefined") {
    customCloudUrl = localStorage.getItem("custom_cloud_url") || "";
}

export const getCloudFunctionUrl = (): string => {
  const url = customCloudUrl || DEFAULT_CLOUD_URL;
  return url.replace(/\/$/, "");
};

export const setCloudFunctionUrl = (url: string) => {
  customCloudUrl = url;
  if (typeof window !== "undefined") {
      if (url) {
        localStorage.setItem("custom_cloud_url", url);
      } else {
        localStorage.removeItem("custom_cloud_url");
      }
  }
};

/**
 * Fetches comics and maps them to the v3.1 proxy endpoint.
 */
export const fetchLibrary = async (): Promise<LibraryItem[]> => {
  const baseUrl = getCloudFunctionUrl();
  if (!baseUrl) return [];

  try {
    const response = await fetch(`${baseUrl}?action=list`, {
      method: 'GET'
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Server error");
      throw new Error(`Cloud Error (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    const rawFiles = data.files || [];

    // v3.1 STRATEGY: 
    // We use 'filename' as the trigger. Version 3.1 of the CF will see 'filename' 
    // and automatically treat it as a proxy request.
    return rawFiles.map((file: any) => ({
      ...file,
      url: `${baseUrl}?filename=${encodeURIComponent(file.name)}&action=download`
    }));
  } catch (err) {
    console.error("Library sync failed:", err);
    throw err;
  }
};

/**
 * Uploads to the cloud and returns a proxy-mapped item.
 */
export const uploadToLibrary = async (file: File): Promise<LibraryItem> => {
  const baseUrl = getCloudFunctionUrl();
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${baseUrl}?action=upload`, {
    method: 'POST',
    body: formData
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Upload failed");
    throw new Error(`Upload Error (${response.status}): ${errorText}`);
  }

  const result = await response.json();
  
  return {
      ...result,
      updated: new Date().toISOString(),
      size: file.size,
      url: `${baseUrl}?filename=${encodeURIComponent(result.name)}&action=download`
  };
};

/**
 * Deletes a file from the cloud library.
 */
export const deleteFromLibrary = async (filename: string): Promise<void> => {
  const baseUrl = getCloudFunctionUrl();
  // Using POST with action=delete to avoid potential firewall/proxy issues with DELETE verb
  const response = await fetch(`${baseUrl}?action=delete&filename=${encodeURIComponent(filename)}`, {
    method: 'POST' 
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Delete failed");
    throw new Error(`Delete Error (${response.status}): ${errorText}`);
  }
};
