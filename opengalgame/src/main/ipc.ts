import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import type { z } from 'zod'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes, errorMessages } from '@common/errors/ErrorCodes'
import type { LogContext } from '@main/logging/LogContext'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import type { AjaxResult, FailureResult } from '@shared/result'

export type RequestContext = {
  requestId: string
  operationId?: string
}

export interface IpcRequestAccess {
  trusted: boolean
  requestId: string
}

export function parseRequest<T>(schema: z.ZodType<T>, input: unknown, access: IpcRequestAccess): T {
  if (!access.trusted) throw new AppException({ code: 4102, msg: '请求来源或资源访问未获授权' })
  const result = schema.safeParse(input)
  if (!result.success) throw new AppException({ code: 4101, msg: '请求参数格式不正确' })
  return result.data
}

export function isSameDocumentUrl(url: string, expected: string): boolean {
  const target = URL.parse(url)
  const document = URL.parse(expected)
  if (!target || !document) return false
  target.hash = ''
  document.hash = ''
  return target.href === document.href
}

interface IpcWindowBinding {
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}

export function isTrustedIpcSender(event: IpcMainInvokeEvent, binding: IpcWindowBinding): boolean {
  const window = binding.getWindow()
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  ) {
    return false
  }
  return isSameDocumentUrl(event.senderFrame.url, binding.rendererUrl)
}

export function createIpcRequestAccess(
  binding: IpcWindowBinding
): (event: IpcMainInvokeEvent) => IpcRequestAccess {
  return (event) => ({
    trusted: isTrustedIpcSender(event, binding),
    requestId: randomUUID()
  })
}

export function toFailureResult(error: unknown): FailureResult {
  if (error instanceof AppException) {
    const msg = /[A-Za-z]:[\\/]|[\\/]/.test(error.message)
      ? errorMessages[ErrorCodes.internalError]
      : error.message
    return error.reason === undefined
      ? { code: error.code, msg }
      : { code: error.code, msg, reason: error.reason }
  }
  return {
    code: ErrorCodes.internalError,
    msg: errorMessages[ErrorCodes.internalError]
  }
}

export class IpcExceptionHandler {
  constructor(
    private readonly logger: LoggerGateway,
    private readonly errorResult: (error: unknown) => FailureResult = toFailureResult
  ) {}

  async handle<T>(
    context: RequestContext,
    action: () => AjaxResult<T> | Promise<AjaxResult<T>>
  ): Promise<AjaxResult<T>> {
    try {
      return await action()
    } catch (error) {
      const result = this.errorResult(error)
      this.recordFailure(context, result.code)
      return result
    }
  }

  private recordFailure(context: RequestContext, errorCode: number): void {
    const logContext: LogContext = {
      requestId: context.requestId,
      errorCode
    }
    if (context.operationId !== undefined) {
      logContext.operationId = context.operationId
    }
    try {
      this.logger.error('请求执行失败', logContext)
    } catch {}
  }
}

export type IpcInvokeHandlers = Record<
  string,
  (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>
>

/** 注册一组明确的 IPC 通道，返回只移除本组通道的注销函数。 */
export function registerIpcHandlers(handlers: IpcInvokeHandlers): () => void {
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler)
  return () => {
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel)
  }
}

export interface IpcRequestHandler {
  <TRequest, TData>(
    schema: z.ZodType<TRequest>,
    input: unknown,
    access: IpcRequestAccess,
    message: string | ((data: TData) => string),
    respond: (request: TRequest) => TData | Promise<TData>
  ): Promise<AjaxResult<TData>>
}

export function createRequestHandler(exceptions: IpcExceptionHandler): IpcRequestHandler {
  return (schema, input, access, message, respond) =>
    exceptions.handle({ requestId: access.requestId }, async () => {
      const data = await respond(parseRequest(schema, input, access))
      return {
        code: ErrorCodes.success,
        msg: typeof message === 'string' ? message : message(data),
        data
      }
    })
}
