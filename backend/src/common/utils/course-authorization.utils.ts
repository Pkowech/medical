import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export async function assertCourseManager(
  prisma: PrismaService,
  courseId: string,
  actorId: string,
): Promise<void> {
  const [course, actor] = await Promise.all([
    prisma.course.findUnique({
      where: { id: courseId },
      select: {
        createdById: true,
        institutionId: true,
        instructors: {
          where: { userId: actorId },
          select: { id: true },
        },
      },
    }),
    prisma.user.findUnique({
      where: { id: actorId },
      select: {
        institutionId: true,
        userRoles: { select: { role: { select: { name: true } } } },
      },
    }),
  ]);
  if (!course) throw new NotFoundException('Course not found');
  if (!actor) throw new NotFoundException('User not found');
  if (actor.userRoles.some(({ role }) => role.name === 'admin')) return;
  if (
    course.institutionId &&
    course.institutionId !== actor.institutionId
  ) {
    throw new ForbiddenException(
      'You cannot manage courses belonging to another institution',
    );
  }
  if (
    course.createdById !== actorId &&
    course.instructors.length === 0
  ) {
    throw new ForbiddenException(
      'Only the course creator or an assigned instructor can manage this course',
    );
  }
}

export async function assertInstitutionAccess(
  prisma: PrismaService,
  institutionId: string,
  actorId: string,
): Promise<void> {
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: {
      institutionId: true,
      userRoles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!actor) throw new NotFoundException('User not found');
  if (actor.userRoles.some(({ role }) => role.name === 'admin')) return;
  if (actor.institutionId !== institutionId) {
    throw new ForbiddenException(
      'You cannot manage content belonging to another institution',
    );
  }
}
