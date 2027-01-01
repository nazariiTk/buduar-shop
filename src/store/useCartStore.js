import { create } from 'zustand';
import { persist } from 'zustand/middleware';

function normalizeMaxStock(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.max(0, Math.floor(num));
}

export const useCartStore = create(
  persist(
    (set) => ({
      items: [],
      addItem: (product) => set((state) => {
        const incomingMax = normalizeMaxStock(product.maxStock);
        if (incomingMax === 0) {
          return state;
        }

        const existingItem = state.items.find(item => item.id === product.id);
        if (existingItem) {
          const effectiveMax = incomingMax ?? normalizeMaxStock(existingItem.maxStock);
          let nextQty = existingItem.quantity + 1;
          if (effectiveMax !== null) {
            nextQty = Math.min(nextQty, Math.max(1, effectiveMax));
          }
          return {
            items: state.items.map(item =>
              item.id === product.id
                ? {
                  ...item,
                  quantity: nextQty,
                  ...(effectiveMax !== null ? { maxStock: effectiveMax } : {}),
                }
                : item
            )
          };
        }

        return {
          items: [
            ...state.items,
            {
              ...product,
              quantity: 1,
              ...(incomingMax !== null ? { maxStock: incomingMax } : {}),
            }
          ]
        };
      }),
      removeItem: (productId) => set((state) => ({
        items: state.items.filter(item => item.id !== productId)
      })),
      updateQuantity: (productId, quantity) => set((state) => ({
        items: state.items.map(item => {
          if (item.id !== productId) return item;
          let nextQty = Math.max(1, Math.floor(Number(quantity) || 1));
          const maxStock = normalizeMaxStock(item.maxStock);
          if (maxStock !== null && maxStock > 0) {
            nextQty = Math.min(nextQty, maxStock);
          }
          return { ...item, quantity: nextQty };
        })
      })),
      syncStockLimits: (stockByArticleId) => set((state) => {
        if (!stockByArticleId || typeof stockByArticleId !== 'object') {
          return state;
        }

        let changed = false;
        const nextItems = state.items.map((item) => {
          if (!(item.id in stockByArticleId)) return item;
          const maxStock = normalizeMaxStock(stockByArticleId[item.id]) ?? 0;
          const nextQty = maxStock > 0 && item.quantity > maxStock
            ? maxStock
            : item.quantity;

          if (item.maxStock === maxStock && item.quantity === nextQty) {
            return item;
          }
          changed = true;
          return { ...item, maxStock, quantity: nextQty };
        });

        return changed ? { items: nextItems } : state;
      }),
      clearCart: () => set({ items: [] })
    }),
    {
      name: 'buduar-cart', // ключ в localStorage
    }
  )
);
