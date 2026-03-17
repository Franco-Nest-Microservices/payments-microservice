import { Inject, Injectable, Logger } from '@nestjs/common';
import { envs } from 'src/config/envs';
import Stripe from 'stripe';
import { PaymentSessionDto } from './dto/payment-session.dto';
import { Request, Response } from 'express';
import { metadata } from 'reflect-metadata/no-conflict';
import { NATS_SERVICE } from 'src/config';
import { ClientProxy } from '@nestjs/microservices';

@Injectable()
export class PaymentsService {

    private readonly stripe = new Stripe(envs.stripeSecret);

    private readonly logger = new Logger("PaymentService")

    constructor(
        @Inject(NATS_SERVICE) private readonly client: ClientProxy
    ){}

    async createPaymentSession(paymentSessionDto: PaymentSessionDto){

        const {currency, items, orderId} = paymentSessionDto

        const line_items = items.map(item => ({
                price_data: {
                    currency: currency,
                    product_data: {
                        name: item.name,                                        
                    },
                    unit_amount: Math.round(item.price*100) // 20 USD
                },
                quantity: item.quantity
            }))

        const session = await this.stripe.checkout.sessions.create({
            // Colocar acá el ID de la orden
            payment_intent_data : {
                metadata: {
                    orderId
                }
            },
            line_items,
            mode: "payment",
            success_url: envs.stripeSuccessUrl,
            cancel_url: envs.stripeCancelUrl,

        })
        return {
            cancelUrl: session.cancel_url,
            successUrl: session.success_url,
            url: session.url
        }
    }

    async stripeWebHook(req : Request,res: Response) {
        const sig = req.headers["stripe-signature"]!
        let event : Stripe.Event;

    
        const endpointSecret = envs.stripeEndpointSecret

        try {
            event = this.stripe.webhooks.constructEvent(req["rawBody"], sig, endpointSecret);
        } catch (error) {
            res.status(400).send(`Webhook Error: ${error.message}`);
            return 
        }

        switch(event.type){
            case "charge.succeeded": 

            const chargeSucceeded = event.data.object;
            const payload = {
                strypePaymentId: chargeSucceeded.id,
                orderId: chargeSucceeded.metadata.orderId,
                receiptUrl: chargeSucceeded.receipt_url
            }

            this.client.emit("payment.succeeded", payload);         

            break;

            default:
                console.log(`Unhandled event type ${event.type}`);
        }
        
        return res.status(200).json({sig: sig})
    }
}
