export type AjaxResult<T = unknown> = {
  code: number
  msg: string
  reason?: string
  data?: T
}

export type FailureResult = {
  code: number
  msg: string
  reason?: string
}

export type Response<T = unknown> = {
  code: number
  msg: string
  data?: T
}
