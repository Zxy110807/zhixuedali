/** 学习搭子里能直接告诉学生的错误：带 HTTP 状态码。 */
export class BuddyError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
