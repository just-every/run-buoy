/**
 * Stripe at the network edge, for customers that a test names itself:
 * {customerId:[{id,start,end,amount,interval,quantity,currency}]}, with days as text and amounts in minor units.
 */
export function stripeEdge(customers,now=Date.now()){
 const seconds=day=>Math.floor(Date.parse(day)/1000),created=Math.floor(now/1000)-86400*400
 const list=data=>Response.json({object:'list',data,has_more:false}),all=()=>Object.values(customers).flat()
 const subscription=(customer,{id,start,end})=>({id,object:'subscription',livemode:false,customer,status:'active',created,
  current_period_start:seconds(start),current_period_end:seconds(end),cancel_at_period_end:false,canceled_at:null,discounts:[]})
 const item=({id,amount,interval='year',quantity=1,currency='usd'})=>({id:'item-'+id,object:'subscription_item',subscription:id,quantity,
  price:{id:'price-'+id,object:'price',livemode:false,billing_scheme:'per_unit',transform_quantity:null,tiers_mode:null,product:'product-'+id,currency,
   unit_amount_decimal:String(amount),recurring:{interval,interval_count:1,usage_type:'licensed'}}})
 return async request=>{
  const url=new URL(request.url),customer=url.searchParams.get('customer')
  if(request.method!=='GET'||url.origin!=='https://api.stripe.com')throw Error('Only reads may reach Stripe')
  if(url.pathname.startsWith('/v1/customers/'))return Response.json({id:url.pathname.split('/').at(-1),object:'customer',livemode:false,created})
  if(url.pathname==='/v1/subscriptions')return list((customers[customer]??[]).map(row=>subscription(customer,row)))
  if(url.pathname==='/v1/subscription_items')return list(all().filter(row=>row.id===url.searchParams.get('subscription')).map(item))
  return list([])
 }
}
