import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TranslateTargetLanguage } from '@opc/shared/domain';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { useUiPrefs } from '@/shared/prefs/useUiPrefs';
import {
  computeContextMenuPosition,
  computeTranslateCardPosition,
  computeTriggerPosition,
  extractCleanSelection,
  isTranslatableTarget,
  type ExtractedSelection,
  type ViewportSize,
} from '../model/selectionExtract';
import { SelectionContextMenu } from './SelectionContextMenu';
import { SelectionTranslateTrigger } from './SelectionTranslateTrigger';
import {
  TranslationPopoverCard,
  type TranslationCardStatus,
} from './TranslationPopoverCard';

interface TriggerState {
  selection: ExtractedSelection;
  position: { left: number; top: number };
}

interface ContextMenuState {
  selection: ExtractedSelection;
  position: { left: number; top: number; submenuSide: 'left' | 'right' };
}

interface CardState {
  charCount: number;
  usedText: string;
  sourceHint: ExtractedSelection['analysis']['sourceHint'];
  targetLanguage: TranslateTargetLanguage;
  status: TranslationCardStatus;
  translatedText: string;
  error?: string;
  pinned: boolean;
  position: { left: number; top: number };
}

const CARD_ESTIMATED_SIZE = { width: 340, height: 210 };
const MENU_ESTIMATED_SIZE = { width: 252, height: 140 };

function getViewportSize(): ViewportSize {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: document.documentElement?.clientWidth || window.innerWidth,
    height: window.innerHeight,
  };
}

function isTranslationOverlayTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return Boolean(target.closest('[data-translate-ui="true"], [data-select-menu="true"]'));
}

/**
 * Top-level selection and context-menu translation orchestrator mounted in AppShell.
 * Listens across readable Markdown/message surfaces (`[data-translatable="true"]`),
 * coordinates the floating Chrome-style trigger, custom right-click menu, streaming
 * translation popover card, and main-process `AbortController` cancellation.
 */
export function SelectionTranslateLayer() {
  const navigate = useNavigate();
  const { targetLanguage } = useUiPrefs((state) => state.translation);
  const updateTranslation = useUiPrefs((state) => state.updateTranslation);

  const [trigger, setTrigger] = useState<TriggerState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [card, setCard] = useState<CardState | null>(null);

  const activeRequestIdRef = useRef<string | null>(null);
  const triggerTimerRef = useRef<number | null>(null);
  const overlayRef = useRef({ trigger, contextMenu, card });
  overlayRef.current = { trigger, contextMenu, card };
  const cardPinnedRef = useRef(false);
  cardPinnedRef.current = Boolean(card?.pinned);

  const cancelActiveTranslation = useCallback(() => {
    const reqId = activeRequestIdRef.current;
    if (!reqId) return;
    activeRequestIdRef.current = null;
    void window.opc?.translation?.cancel(reqId).catch(() => undefined);
  }, []);

  // Subscribe to streaming translation deltas from main process.
  useEffect(() => {
    const bridge = window.opc?.translation;
    if (!bridge) return undefined;
    return bridge.onStreamEvent((event) => {
      if (event.requestId !== activeRequestIdRef.current) return;
      if (event.kind === 'delta' && event.text !== undefined) {
        setCard((prev) =>
          prev
            ? {
                ...prev,
                status: 'translating',
                translatedText: event.text ?? prev.translatedText,
                error: undefined,
              }
            : null,
        );
      } else if (event.kind === 'done' && event.text !== undefined) {
        setCard((prev) =>
          prev
            ? {
                ...prev,
                status: 'done',
                translatedText: event.text ?? prev.translatedText,
                error: undefined,
              }
            : null,
        );
      } else if (event.kind === 'error') {
        setCard((prev) =>
          prev
            ? {
                ...prev,
                status: 'error',
                error: event.error || prev.error,
              }
            : null,
        );
      }
    });
  }, []);

    const executeTranslation = useCallback(
    async (params: {
      text: string;
      target: TranslateTargetLanguage;
      sourceHint: string;
    }) => {
      const bridge = window.opc?.translation;
      if (!bridge) return;

      cancelActiveTranslation();
      const requestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeRequestIdRef.current = requestId;

      try {
        const result = await bridge.translate({
          requestId,
          text: params.text,
          targetLanguage: params.target,
          sourceLanguage: params.sourceHint !== 'auto' ? params.sourceHint : undefined,
        });
        if (activeRequestIdRef.current !== requestId) return;
        activeRequestIdRef.current = null;

        if (result.aborted) return;
        if (!result.ok) {
          setCard((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'error',
                  error: result.error || '翻译失败',
                }
              : null,
          );
          return;
        }

        setCard((prev) =>
          prev
            ? {
                ...prev,
                status: 'done',
                translatedText: result.translatedText ?? prev.translatedText,
                error: undefined,
              }
            : null,
        );
      } catch (caught) {
        if (activeRequestIdRef.current !== requestId) return;
        activeRequestIdRef.current = null;
        setCard((prev) =>
          prev
            ? {
                ...prev,
                status: 'error',
                error: caught instanceof Error ? caught.message : String(caught),
              }
            : null,
        );
      }
    },
    [cancelActiveTranslation],
  );

  const openCardForSelection = useCallback(
    (selection: ExtractedSelection, desiredLanguage: TranslateTargetLanguage) => {
      setTrigger(null);
      setContextMenu(null);

      const viewport = getViewportSize();
      const position = computeTranslateCardPosition(selection.anchorRect, CARD_ESTIMATED_SIZE, viewport);
      const { text, charCount, overLimit, truncatedText, sourceHint } = selection.analysis;

      if (desiredLanguage !== targetLanguage) {
        updateTranslation({ targetLanguage: desiredLanguage });
      }

      if (overLimit) {
        cancelActiveTranslation();
        setCard({
          charCount,
          usedText: truncatedText,
          sourceHint,
          targetLanguage: desiredLanguage,
          status: 'awaiting-truncate',
          translatedText: '',
          pinned: false,
          position,
        });
        return;
      }

      setCard({
        charCount,
        usedText: text,
        sourceHint,
        targetLanguage: desiredLanguage,
        status: 'translating',
        translatedText: '',
        pinned: false,
        position,
      });

      void executeTranslation({
        text,
        target: desiredLanguage,
        sourceHint,
      });
    },
    [cancelActiveTranslation, executeTranslation, targetLanguage, updateTranslation],
  );

  // Global selection & right-click listeners scoped to `[data-translatable="true"]`.
  useEffect(() => {
    const clearTriggerTimer = () => {
      if (triggerTimerRef.current !== null) {
        window.clearTimeout(triggerTimerRef.current);
        triggerTimerRef.current = null;
      }
    };

    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (isTranslationOverlayTarget(event.target)) return;
      clearTriggerTimer();

      triggerTimerRef.current = window.setTimeout(() => {
        if (!useUiPrefs.getState().translation.showSelectionTrigger) {
          setTrigger(null);
          return;
        }
        const selection = window.getSelection();
        const extracted = extractCleanSelection(selection, { x: event.clientX, y: event.clientY });
        if (!extracted) {
          setTrigger(null);
          return;
        }
        const position = computeTriggerPosition(extracted.tailRect, getViewportSize());
        setTrigger({ selection: extracted, position });
      }, 110);
    };

    const onContextMenu = (event: MouseEvent) => {
      if (isTranslationOverlayTarget(event.target)) return;
      const targetNode = event.target as Node | null;
      if (!isTranslatableTarget(targetNode)) return;

      const extracted = extractCleanSelection(window.getSelection(), {
        x: event.clientX,
        y: event.clientY,
      });
      if (!extracted) return;

      event.preventDefault();
      clearTriggerTimer();
      setTrigger(null);
      const position = computeContextMenuPosition(
        { x: event.clientX, y: event.clientY },
        MENU_ESTIMATED_SIZE,
        getViewportSize(),
      );
      setContextMenu({ selection: extracted, position });
    };

    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        clearTriggerTimer();
        setTrigger(null);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (isTranslationOverlayTarget(event.target)) return;
      setContextMenu(null);
      if (event.button === 0) {
        setTrigger(null);
        if (!cardPinnedRef.current) {
          setCard((prev) => {
            if (prev) cancelActiveTranslation();
            return null;
          });
        }
      }
    };

    const onScroll = (event: Event) => {
      if (isTranslationOverlayTarget(event.target)) return;
      clearTriggerTimer();
      setTrigger(null);
      setContextMenu(null);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const current = overlayRef.current;
      if (current.contextMenu) {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu(null);
        return;
      }
      if (current.trigger) {
        event.preventDefault();
        event.stopPropagation();
        setTrigger(null);
        return;
      }
      if (current.card) {
        event.preventDefault();
        event.stopPropagation();
        cancelActiveTranslation();
        setCard(null);
      }
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      clearTriggerTimer();
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [cancelActiveTranslation]);

  useEffect(() => () => cancelActiveTranslation(), [cancelActiveTranslation]);

  const closeCard = () => {
    cancelActiveTranslation();
    setCard(null);
  };

  return (
    <>
      {trigger && !contextMenu ? (
        <SelectionTranslateTrigger
          position={trigger.position}
          charCount={trigger.selection.analysis.charCount}
          overLimit={trigger.selection.analysis.overLimit}
          onOpen={() => openCardForSelection(trigger.selection, targetLanguage)}
        />
      ) : null}

      {contextMenu ? (
        <SelectionContextMenu
          position={contextMenu.position}
          charCount={contextMenu.selection.analysis.charCount}
          overLimit={contextMenu.selection.analysis.overLimit}
          targetLanguage={targetLanguage}
          onCopy={() => {
            const selected = contextMenu.selection.text;
            setContextMenu(null);
            void copyTextToClipboard(selected);
          }}
          onTranslate={(lang) => openCardForSelection(contextMenu.selection, lang)}
        />
      ) : null}

      {card ? (
        <TranslationPopoverCard
          charCount={card.charCount}
          sourceHint={card.sourceHint}
          targetLanguage={card.targetLanguage}
          status={card.status}
          translatedText={card.translatedText}
          error={card.error}
          pinned={card.pinned}
          position={card.position}
          onChangeTargetLanguage={(nextLang) => {
            updateTranslation({ targetLanguage: nextLang });
            setCard((prev) =>
              prev
                ? {
                    ...prev,
                    targetLanguage: nextLang,
                    ...(prev.status === 'awaiting-truncate'
                      ? {}
                      : { status: 'translating', translatedText: '', error: undefined }),
                  }
                : null,
            );
            if (card.status !== 'awaiting-truncate') {
              void executeTranslation({
                text: card.usedText,
                target: nextLang,
                sourceHint: card.sourceHint,
              });
            }
          }}
          onConfirmTruncate={() => {
            setCard((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'translating',
                    translatedText: '',
                    error: undefined,
                  }
                : null,
            );
            void executeTranslation({
              text: card.usedText,
              target: card.targetLanguage,
              sourceHint: card.sourceHint,
            });
          }}
          onRetranslate={() => {
            if (card.status === 'awaiting-truncate') return;
            setCard((prev) =>
              prev
                ? { ...prev, status: 'translating', translatedText: '', error: undefined }
                : null,
            );
            void executeTranslation({
              text: card.usedText,
              target: card.targetLanguage,
              sourceHint: card.sourceHint,
            });
          }}
          onTogglePin={() => setCard((prev) => (prev ? { ...prev, pinned: !prev.pinned } : null))}
          onOpenModelSettings={() => {
            closeCard();
            navigate('/settings?page=llm');
          }}
          onPositionChange={(nextPos) =>
            setCard((prev) => (prev ? { ...prev, position: nextPos } : null))
          }
          onClose={closeCard}
        />
      ) : null}
    </>
  );
}
