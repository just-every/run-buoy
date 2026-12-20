import {accountTools} from './account'
import type {Bindings} from '../../auth.server'
import {outreachTool} from './outreach'
import {readTools} from './reads'
import {preparationTools} from './preparations'
import {experimentTools} from './experiments'
export const buoyTools=(env:Bindings)=>[...accountTools(env),...readTools(env),...preparationTools(env),...experimentTools(env),outreachTool(env)]
