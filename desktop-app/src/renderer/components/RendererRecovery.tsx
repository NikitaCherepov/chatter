import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "../lib/auth";
import type { RendererRecoveryState } from "../../main/renderer-recovery";

const normal: RendererRecoveryState = {
  safeMode: false,
  reason: null,
  recoveredAt: null,
};
const Context = createContext({ ...normal, ready: true });
export const useRendererRecovery = () => useContext(Context);

export function RendererRecoveryProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { initialized, user } = useAuth();
  const [state, setState] = useState({
    ...normal,
    safeMode: !!window.electronAPI?.rendererRecoveryState,
    ready: !window.electronAPI?.rendererRecoveryState,
  });
  useEffect(() => {
    let active = true;
    if (!window.electronAPI?.rendererRecoveryState) return;
    void window.electronAPI
      .rendererRecoveryState()
      .then((value) => {
        if (active) setState({ ...value, ready: true });
      })
      .catch((error) => {
        // Fail closed for optional UI, while the ordinary chat remains available.
        console.error("[renderer-recovery] state unavailable", error);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    // NotificationHost clears the old queue when the account scope changes.
    if (!initialized || !user?.id || !state.ready || !state.safeMode) return;
    toast.warning(t("rendererRecovery.title"), {
      id: "renderer-recovery",
      duration: Infinity,
      closeButton: false,
      dismissible: false,
      style: { display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)" },
      actionButtonStyle: { gridColumn: 2, margin: 0, justifySelf: "start", whiteSpace: "normal" },
      description: t("rendererRecovery.description"),
      action: {
        label: t("rendererRecovery.restore"),
        onClick: () => {
          void window.electronAPI
            .rendererRecoveryEnable()
            .then((value) => {
              setState({ ...value, ready: true });
              toast.dismiss("renderer-recovery");
            })
            .catch(() => toast.error(t("rendererRecovery.restoreError")));
        },
      },
    });
    return () => {
      toast.dismiss("renderer-recovery");
    };
  }, [initialized, user?.id, state.ready, state.safeMode, t]);
  return <Context.Provider value={state}>{children}</Context.Provider>;
}
