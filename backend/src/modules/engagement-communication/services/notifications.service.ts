import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { Notification, NotificationPriority } from '@prisma/client';
import { PushNotificationsService } from './push-notifications.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pushNotificationsService: PushNotificationsService,
  ) {}

  /**
   * UX-001: Check if notification exceeds daily severity limit
   */
  private async checkThrottleLimit(
    userId: string,
    priority: NotificationPriority,
  ): Promise<boolean> {
    const limits: Record<NotificationPriority, number> = {
      [NotificationPriority.low]: Infinity,
      [NotificationPriority.medium]: 3,
      [NotificationPriority.high]: 3,
      [NotificationPriority.urgent]: 1,
    };

    const limit = limits[priority];
    if (limit === Infinity) {
      return true; // No throttling for suggestions
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const count = await (this.prisma as any).notification.count({
      where: {
        userId,
        priority,
        createdAt: { gte: todayStart },
        throttled: false,
      },
    });

    return count < limit;
  }

  async create(
    userId: string,
    content: string,
    type?: string,
    metadata?: any,
    priority: NotificationPriority = NotificationPriority.low,
    sendViaPush = true,
    sourceKey?: string,
  ) {
    // UX-001: Check throttle
    const canSend = await this.checkThrottleLimit(userId, priority);

    let notification: Notification;
    if (sourceKey) {
      const result = await this.prisma.notification.createMany({
        data: {
          userId,
          sourceKey,
          message: content,
          type: type || 'info',
          metadata: metadata || {},
          priority,
          throttled: !canSend,
          sentViaPush: false,
        },
        skipDuplicates: true,
      });
      notification = await this.prisma.notification.findUniqueOrThrow({
        where: { sourceKey },
      });
      if (result.count === 0) return notification;
    } else if (!canSend) {
      this.logger.warn(
        `Notification throttled for user ${userId}, priority: ${priority}`,
      );

      // Still create notification but mark as throttled
      notification = await this.prisma.notification.create({
        data: {
          userId,
          message: content,
          type: type || 'info',
          metadata: metadata || {},
          priority,
          throttled: true,
          sentViaPush: false,
        },
      });
    } else {
      notification = await this.prisma.notification.create({
        data: {
          userId,
          message: content,
          type: type || 'info',
          metadata: metadata || {},
          priority,
          throttled: false,
          sentViaPush: false,
        },
      });
    }

    if (!canSend) return notification;

    if (sendViaPush) {
      const title =
        typeof metadata?.title === 'string' ? metadata.title : 'MedTrack Hub';
      const actionUrl =
        typeof metadata?.actionUrl === 'string' ? metadata.actionUrl : '/notifications';
      void this.pushNotificationsService
        .sendToUser(userId, { title, body: content, url: actionUrl })
        .then(async sent => {
          if (sent) {
            await this.prisma.notification.update({
              where: { id: notification.id },
              data: { sentViaPush: true },
            });
          }
        })
        .catch(error => {
          this.logger.error(
            `Could not deliver push for notification ${notification.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
    }

    return notification;
  }

  async findByUser(userId: string, page: number = 1, limit: number = 10) {
    const skip = (page - 1) * limit;
    return await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    });
  }

  async markAsRead(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notification) {
      throw new NotFoundException(
        'Notification not found or not owned by user',
      );
    }
    return await this.prisma.notification.update({
      where: { id: notificationId },
      data: { read: true },
    });
  }

  async delete(notificationId: string, userId: string): Promise<void> {
    // Use deleteMany to ensure we only delete if the notification belongs to the user
    const result = await this.prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });

    if (result.count === 0) {
      throw new NotFoundException(
        'Notification not found or not owned by user',
      );
    }
  }
}
