import { BadGatewayException, BadRequestException, HttpException, HttpStatus, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { CampaignsService } from './campaigns.service';
import type { CampaignChannel } from './campaign.dto';
import type { CampaignAiComposeDto } from './campaign-ai.dto';
import { CampaignAiProviderError } from './campaign-ai.provider';
import type { CampaignMessageProvider } from './campaign-ai.provider';

export const CAMPAIGN_MESSAGE_PROVIDER = 'CAMPAIGN_MESSAGE_PROVIDER';
const outputSchema = z.object({
  messages: z.array(z.object({
    channel: z.enum(['sms', 'whatsapp', 'email']),
    subject: z.string().max(200).optional(),
    content: z.string().trim().min(1).max(16000),
  }).strict()).min(1).max(3),
}).strict();

export type ComposedMessage = { channel: CampaignChannel; subject?: string; content: string };

@Injectable()
export class CampaignAiService {
  constructor(
    @Inject(CAMPAIGN_MESSAGE_PROVIDER) private readonly provider: CampaignMessageProvider,
    private readonly campaigns: CampaignsService,
  ) {}

  async compose(ownerUserId: string, dto: CampaignAiComposeDto): Promise<{ messages: ComposedMessage[] }> {
    if (dto.campaignId) await this.campaigns.assertOwned(ownerUserId, dto.campaignId);
    const channels = [...new Set(dto.channels)];
    if (channels.length !== dto.channels.length) throw new BadRequestException('Choose each campaign channel only once.');
    if (dto.action === 'generate') {
      if (dto.channel || dto.currentMessage) throw new BadRequestException('A target channel is not used when generating all selected messages.');
    } else {
      if (!dto.channel || !channels.includes(dto.channel)) throw new BadRequestException('Choose a channel that is selected for this campaign.');
      if (!dto.currentMessage) throw new BadRequestException('The current channel message is required.');
      if (dto.action === 'enhance' && !dto.currentMessage.content.trim()) throw new BadRequestException('Write a message before enhancing it.');
    }

    const requestedChannels = dto.action === 'generate' ? channels : [dto.channel!];
    let raw: unknown;
    try {
      raw = await this.provider.compose({
        action: dto.action,
        brief: dto.brief.trim(),
        channels: requestedChannels,
        ...(dto.channel ? { channel: dto.channel } : {}),
        ...(dto.instruction?.trim() ? { instruction: dto.instruction.trim() } : {}),
        ...(dto.channelInstructions ? { channelInstructions: Object.fromEntries(Object.entries(dto.channelInstructions).map(([channel, value]) => [channel, value?.trim() ?? ''])) } : {}),
        ...(dto.currentMessage ? { currentMessage: dto.currentMessage } : {}),
      });
    } catch (error) {
      if (error instanceof CampaignAiProviderError) {
        if (error.reason === 'not_configured') throw new ServiceUnavailableException('AI campaign composition is not configured.');
        if (error.reason === 'rate_limited') throw new HttpException('The AI provider is busy. Please try again shortly.', HttpStatus.TOO_MANY_REQUESTS);
        if (error.reason === 'timeout') throw new ServiceUnavailableException('AI composition timed out. Please try again.');
        if (error.reason === 'invalid_response') throw new BadGatewayException('The AI provider returned an invalid message response. Please try again.');
      }
      throw new ServiceUnavailableException('AI composition is temporarily unavailable. Please try again.');
    }

    const parsed = outputSchema.safeParse(raw);
    if (!parsed.success) throw new BadGatewayException('The AI provider returned an invalid message response. Please try again.');
    const messages = parsed.data.messages;
    const returnedChannels = messages.map(({ channel }) => channel);
    if (new Set(returnedChannels).size !== returnedChannels.length ||
        requestedChannels.length !== returnedChannels.length ||
        requestedChannels.some((channel) => !returnedChannels.includes(channel))) {
      throw new BadGatewayException('The AI provider returned an incomplete message response. Please try again.');
    }
    for (const message of messages) {
      if (message.channel === 'email' && !message.subject?.trim()) throw new BadGatewayException('The AI provider returned an incomplete email. Please try again.');
      if (message.channel !== 'email' && message.subject !== undefined) throw new BadGatewayException('The AI provider returned an invalid message response. Please try again.');
      if (message.channel === 'sms' && message.content.length > 500) throw new BadGatewayException('The AI provider returned an overly long SMS. Please try again.');
    }
    return { messages: messages.map((message) => ({ ...message, content: message.content.trim(), ...(message.subject ? { subject: message.subject.trim() } : {}) })) };
  }
}
