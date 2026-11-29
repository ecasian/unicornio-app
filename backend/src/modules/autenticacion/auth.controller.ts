import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public, RequirePermission } from './auth.security.js';
import type { AuthenticatedRequest, AuthenticatedUser } from './auth.security.js';
import { ActivateInvitationDto, CreateInvitationDto, CreateUserDto, InvitationTokenDto, LoginDto, ResetPasswordDto, SetActiveDto, SetRolesDto } from './auth.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('csrf')
  csrf(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.csrf(request, response);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() body: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.login(body.username, body.password, request, response);
  }

  @Public()
  @Post('invitations/preview')
  @HttpCode(200)
  previewInvitation(@Body() body: InvitationTokenDto) { return this.auth.previewInvitation(body.token); }

  @Public()
  @Post('invitations/activate')
  @HttpCode(200)
  activateInvitation(@Body() body: ActivateInvitationDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.auth.activateInvitation(body.token, body.pin, response, (request as AuthenticatedRequest).auditRequestId);
  }

  @RequirePermission('auth:session')
  @Get('session')
  current(@Req() request: AuthenticatedRequest) {
    return this.auth.current(request);
  }

  @RequirePermission('auth:session')
  @Post('logout')
  @HttpCode(200)
  logout(@Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    return this.auth.logout(request, response);
  }

  @RequirePermission('usuarios:manage')
  @Get('users')
  users() { return this.auth.listUsers(); }

  @RequirePermission('usuarios:manage')
  @Post('users')
  createUser(@Body() body: CreateUserDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.createUser(body, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Patch('users/:id/active')
  setActive(@Param('id', ParseIntPipe) id: number, @Body() body: SetActiveDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.setUserActive(id, body.activo, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Put('users/:id/roles')
  setRoles(@Param('id', ParseIntPipe) id: number, @Body() body: SetRolesDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.setUserRoles(id, body.roles, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Patch('users/:id/password')
  resetPassword(@Param('id', ParseIntPipe) id: number, @Body() body: ResetPasswordDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.resetPassword(id, body.password, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Get('roles')
  roles() { return this.auth.listRoles(); }

  @RequirePermission('usuarios:manage')
  @Delete('users/:id')
  removeInactiveUser(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    if (!user.roles.includes('ADMIN_GENERAL')) throw new ForbiddenException('Solo un administrador general puede eliminar cuentas');
    return this.auth.removeInactiveUser(id, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Post('invitations')
  createInvitation(@Body() body: CreateInvitationDto, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.createInvitation(body.usuarioId, body.venceEnMinutos, user.id, request.auditRequestId);
  }

  @RequirePermission('usuarios:manage')
  @Get('personal-devices')
  listPersonalDevices() { return this.auth.listPersonalDevices(); }

  @RequirePermission('usuarios:manage')
  @Delete('personal-devices/:id')
  revokePersonalDevice(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.auth.revokePersonalDevice(id, user.id, request.auditRequestId);
  }

  @RequirePermission('auditoria:read')
  @Get('audit')
  audit(@Query('take') take?: string) {
    const count = take && /^\d+$/.test(take) ? Number(take) : 100;
    return this.auth.listAudit(count);
  }
}
