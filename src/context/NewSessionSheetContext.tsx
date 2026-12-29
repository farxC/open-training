import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

interface NewSessionSheetValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

const NewSessionSheetContext = createContext<NewSessionSheetValue>({
  isOpen: false,
  open: () => {},
  close: () => {},
});

/** Open state of the "Registrar treino" sheet, shared by the tab bar, the
 *  sidebar and the sheet itself (mounted once in AppShell). */
export function NewSessionSheetProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const value = useMemo(() => ({ isOpen, open, close }), [isOpen, open, close]);
  return <NewSessionSheetContext.Provider value={value}>{children}</NewSessionSheetContext.Provider>;
}

export function useNewSessionSheet(): NewSessionSheetValue {
  return useContext(NewSessionSheetContext);
}
