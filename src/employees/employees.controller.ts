
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import type { Request } from 'express';

import { EmployeesService } from './employees.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { GetEmployeesDto } from './dto/get-employees.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('employees')
@UseGuards(AuthGuard)
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get()
  getEmployees(
    @Req() request: AuthenticatedRequest,
    @Query() query: GetEmployeesDto,
  ) {
    return this.employeesService.getEmployees({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      query,
    });
  }

  @Get(':id')
  getEmployeeById(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new BadRequestException('Invalid employee ID');
    }

    return this.employeesService.getEmployeeById({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      employeeId: id,
    });
  }

  @Post()
  createEmployee(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateEmployeeDto,
  ) {
    return this.employeesService.createEmployee({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      body,
    });
  }

  @Patch(':id')
  updateEmployee(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateEmployeeDto,
  ) {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new BadRequestException('Invalid employee ID');
    }

    return this.employeesService.updateEmployee({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      employeeId: id,
      body,
    });
  }

  @Delete(':id')
  deleteEmployee(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new BadRequestException('Invalid employee ID');
    }

    return this.employeesService.deleteEmployee({
      enterpriseId: request.user.enterpriseId,
      loginId: request.user.sub,
      employeeId: id,
    });
  }
}
