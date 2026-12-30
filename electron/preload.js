'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response || response.ok !== true) {
    throw new Error(response?.error || 'The request could not be completed.');
  }
  return response.data;
}

const api = {
  getAllProducts: () => invoke('products:list'),
  createProduct: (productData, imageItems) => invoke('products:create', productData, imageItems),
  updateProduct: (id, productData, newImages, removedEmbeddingIds) =>
    invoke('products:update', id, productData, newImages, removedEmbeddingIds),
  deleteProduct: (id) => invoke('products:delete', id),
  exportBackup: () => invoke('backup:export'),
  importBackup: () => invoke('backup:import'),
};

contextBridge.exposeInMainWorld('api', Object.freeze(api));
