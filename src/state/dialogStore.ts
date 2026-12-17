import { create } from 'zustand';
import type { SourceType } from '../domain/models';

export type ListFormRequest =
  | { mode: 'add'; initialTab?: SourceType }
  | { mode: 'edit'; listId: string };

interface DialogState {
  listForm: ListFormRequest | null;
  openAddList: (initialTab?: SourceType) => void;
  openEditList: (listId: string) => void;
  closeListForm: () => void;
}

export const useDialogStore = create<DialogState>((set) => ({
  listForm: null,
  openAddList: (initialTab) => set({ listForm: { mode: 'add', initialTab } }),
  openEditList: (listId) => set({ listForm: { mode: 'edit', listId } }),
  closeListForm: () => set({ listForm: null }),
}));
