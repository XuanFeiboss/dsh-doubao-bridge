import { Context } from '@deepseek-ai/cordis';

/**
 * 浏览器半边：只做一件事——把豆包桥入口挂到输入框 dock 上。
 */

declare const inject: string[];
declare function apply(ctx: Context): void;

export { apply, inject };
