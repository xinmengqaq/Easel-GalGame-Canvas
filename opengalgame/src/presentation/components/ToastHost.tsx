import { clsx } from 'clsx'
import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement
} from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'

import { feedbackToastTarget, subscribeFeedbackToastTarget } from '../feedback/toastHostTarget'
import styles from './ToastHost.module.css'

const TOAST_WIDTH = 380
const TOAST_MIN_WIDTH = 240
const COMPACT_WIDTH = 340
const TOAST_RIGHT_OFFSET = 24
const DIALOG_GUTTER = 16

/**
 * 原生 modal 打开后位于 top layer，modal 外的 fixed 提示会被遮罩盖住。
 * 把全局提示挂到最上层已打开的原生 dialog 内，提示仍按视口右上角定位。
 */
function useTopLayerDialog(): HTMLDialogElement | null {
  const [target, setTarget] = useState<HTMLDialogElement | null>(null)

  useEffect(() => {
    const update = (): void => {
      const dialogs = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]'))
      setTarget(dialogs.at(-1) ?? null)
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open']
    })
    return () => observer.disconnect()
  }, [])

  return target
}

function useSpaceBesideDialog(dialog: HTMLDialogElement | null): number | null {
  const [measured, setMeasured] = useState<{ dialog: HTMLDialogElement; space: number } | null>(
    null
  )

  useLayoutEffect(() => {
    if (dialog === null) return
    const update = (): void => {
      const { right } = dialog.getBoundingClientRect()
      setMeasured({
        dialog,
        space: window.innerWidth - right - TOAST_RIGHT_OFFSET - DIALOG_GUTTER
      })
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(dialog)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [dialog])

  return measured?.dialog === dialog ? measured.space : null
}

export function ToastHost(): ReactElement {
  const feedbackTarget = useSyncExternalStore(
    subscribeFeedbackToastTarget,
    feedbackToastTarget,
    () => null
  )
  const topLayerDialog = useTopLayerDialog()
  const spaceBesideDialog = useSpaceBesideDialog(topLayerDialog)
  const embedded = feedbackTarget !== null
  const target = feedbackTarget ?? topLayerDialog
  const width =
    spaceBesideDialog === null
      ? TOAST_WIDTH
      : Math.max(TOAST_MIN_WIDTH, Math.min(TOAST_WIDTH, spaceBesideDialog))
  const toaster = (
    <Toaster
      className={clsx(
        styles.host,
        embedded && styles.embedded,
        !embedded && width < COMPACT_WIDTH && styles.compact
      )}
      style={embedded ? undefined : ({ '--width': `${width}px` } as CSSProperties)}
      position={embedded ? 'top-center' : 'top-right'}
      offset={embedded ? 0 : { top: 96, right: 24 }}
      mobileOffset={embedded ? 0 : { top: 96, right: 16 }}
      gap={embedded ? 6 : 8}
      closeButton
      toastOptions={{ closeButtonAriaLabel: '关闭通知' }}
      visibleToasts={embedded ? 1 : 3}
      duration={embedded ? 3000 : 4000}
    />
  )
  return target ? createPortal(toaster, target) : toaster
}
