/* 会议室页面上下文注入键：RoomView provide 共享 ctx，子组件 inject 后按需解构 ref 与动作 */
export const ROOM_CONTEXT = Symbol('room-context')
