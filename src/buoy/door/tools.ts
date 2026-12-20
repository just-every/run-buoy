import {taskCompletionTool} from './task-completion'
import {accountTools} from './account'
import type {Bindings} from '../../auth.server'
import {outreachTool} from './outreach'
import {readTools} from './reads'
import {preparationTools} from './preparations'
import {experimentTools} from './experiments'
export const buoyTools=(env:Bindings)=>[...accountTools(env),...readTools(env),...preparationTools(env),taskCompletionTool(env),...experimentTools(env),outreachTool(env)]
