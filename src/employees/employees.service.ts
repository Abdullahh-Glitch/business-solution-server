import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { GetEmployeesDto } from './dto/get-employees.dto';

interface EmployeeParams {
  enterpriseId: number;
  loginId: number;
}

interface GetEmployeesParams extends EmployeeParams {
  query: GetEmployeesDto;
}

interface CreateEmployeeParams extends EmployeeParams {
  body: CreateEmployeeDto;
}

interface UpdateEmployeeParams extends EmployeeParams {
  employeeId: number;
  body: UpdateEmployeeDto;
}

interface EmployeeIdParams extends EmployeeParams {
  employeeId: number;
}

@Injectable()
export class EmployeesService {
  constructor(private readonly databaseService: DatabaseService) {}

  private getOptionalText(value: unknown): string | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    if (typeof value !== 'string') {
      throw new BadRequestException('Invalid text value');
    }

    return value.trim() || null;
  }

  private getOptionalNumber(value: unknown, fieldName: string): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const numberValue = Number(value);

    if (!Number.isFinite(numberValue)) {
      throw new BadRequestException(`Invalid ${fieldName}`);
    }

    return numberValue;
  }

  private getSignedOpeningBalance(
    amount: number | null,
    balanceType?: 'DR' | 'CR',
  ): number {
    if (amount === null || amount === undefined) {
      return 0;
    }

    return balanceType === 'CR' ? -amount : amount;
  }

  private async validateEmployeeCategory(
    enterpriseId: number,
    employeeCategoryId: number | null,
  ): Promise<void> {
    if (employeeCategoryId === null) {
      return;
    }

    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int(), enterpriseId)
      .input('employeeCategoryId', sql.Int(), employeeCategoryId).query(`
        SELECT Id
        FROM dbo.EmployeeCategories
        WHERE EnterpriseId = @enterpriseId
          AND Id = @employeeCategoryId
          AND Deleted = 0
      `);

    if (!result.recordset.length) {
      throw new BadRequestException('Invalid employee category');
    }
  }

  async getEmployees(params: GetEmployeesParams) {
    const { enterpriseId, query } = params;

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const offset = (page - 1) * limit;

    const request = this.databaseService.connection.request();

    request.input('enterpriseId', sql.Int(), enterpriseId);
    request.input('offset', sql.Int(), offset);
    request.input('limit', sql.Int(), limit);

    let filters = `
      e.EnterpriseId = @enterpriseId
      AND e.Deleted = 0
      AND a.Deleted = 0
    `;

    if (query.employeeCategoryId !== undefined) {
      request.input('employeeCategoryId', sql.Int(), query.employeeCategoryId);

      filters += ` AND e.EmployeeCategoryId = @employeeCategoryId`;
    }

    if (query.search?.trim()) {
      request.input('search', sql.NVarChar(100), `%${query.search.trim()}%`);

      filters += `
        AND (
          a.Name LIKE @search
          OR a.CNICNo LIKE @search
          OR a.PhoneNo LIKE @search
          OR a.MobileNo LIKE @search
        )
      `;
    }

    const result = await request.query(`
      SELECT
        e.Id AS employeeId,
        e.AccountId AS accountId,
        e.EmployeeCategoryId AS employeeCategoryId,
        ec.Name AS employeeCategoryName,
        e.BasicSalary AS basicSalary,
        e.JoinDate AS joinDate,
        e.FuelAllowance AS fuelAllowance,
        e.MobileAllowance AS mobileAllowance,
        e.DutyTimeIn AS dutyTimeIn,
        e.DutyTimeOut AS dutyTimeOut,
        e.InActive AS employeeInactive,

        a.Name AS name,
        a.CNICNo AS cnicNo,
        a.PhoneNo AS phoneNo,
        a.MobileNo AS mobileNo,
        a.Address AS address,
        a.Remarks AS remarks,
        a.AccountOB AS accountOB,
        a.CountryId AS countryId,
        a.PictureURL AS pictureURL,
        a.Inactive AS accountInactive

      FROM dbo.Employees e
      INNER JOIN dbo.Accounts a
        ON a.EnterpriseId = e.EnterpriseId
        AND a.Id = e.AccountId

      LEFT JOIN dbo.EmployeeCategories ec
        ON ec.EnterpriseId = e.EnterpriseId
        AND ec.Id = e.EmployeeCategoryId

      WHERE ${filters}

      ORDER BY e.Id DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;

      SELECT COUNT(*) AS total
      FROM dbo.Employees e
      INNER JOIN dbo.Accounts a
        ON a.EnterpriseId = e.EnterpriseId
        AND a.Id = e.AccountId
      WHERE ${filters};
    `);

    const recordsets = result.recordsets as sql.IRecordSet<any>[];

    const total = recordsets[1][0].total;

    return {
      data: recordsets[0],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getEmployeeById(params: EmployeeIdParams) {
    const { enterpriseId, employeeId } = params;

    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int(), enterpriseId)
      .input('employeeId', sql.Int(), employeeId).query(`
        SELECT
          e.Id AS employeeId,
          e.AccountId AS accountId,
          e.EmployeeCategoryId AS employeeCategoryId,
          ec.Name AS employeeCategoryName,
          e.BasicSalary AS basicSalary,
          e.JoinDate AS joinDate,
          e.FuelAllowance AS fuelAllowance,
          e.MobileAllowance AS mobileAllowance,
          e.DutyTimeIn AS dutyTimeIn,
          e.DutyTimeOut AS dutyTimeOut,
          e.InActive AS employeeInactive,

          a.Name AS name,
          a.CNICNo AS cnicNo,
          a.PhoneNo AS phoneNo,
          a.MobileNo AS mobileNo,
          a.Address AS address,
          a.Remarks AS remarks,
          a.AccountOB AS accountOB,
          a.CountryId AS countryId,
          a.PictureURL AS pictureURL,
          a.Inactive AS accountInactive

        FROM dbo.Employees e
        INNER JOIN dbo.Accounts a
          ON a.EnterpriseId = e.EnterpriseId
          AND a.Id = e.AccountId

        LEFT JOIN dbo.EmployeeCategories ec
          ON ec.EnterpriseId = e.EnterpriseId
          AND ec.Id = e.EmployeeCategoryId

        WHERE e.EnterpriseId = @enterpriseId
          AND e.Id = @employeeId
          AND e.Deleted = 0
          AND a.Deleted = 0
      `);

    if (!result.recordset.length) {
      throw new NotFoundException('Employee not found');
    }

    return result.recordset[0];
  }

  async createEmployee(params: CreateEmployeeParams) {
    const { enterpriseId, loginId, body } = params;

    const name = body.name?.trim();

    if (!name) {
      throw new BadRequestException('Employee name is required');
    }

    const employeeCategoryId = this.getOptionalNumber(
      body.employeeCategoryId,
      'employee category',
    );

    await this.validateEmployeeCategory(enterpriseId, employeeCategoryId);

    const accountOB = this.getOptionalNumber(body.accountOB, 'opening balance');

    const signedOpeningBalance = this.getSignedOpeningBalance(
      accountOB,
      body.balanceType,
    );

    const transaction = new sql.Transaction(this.databaseService.connection);

    await transaction.begin();

    try {
      const accountResult = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('name', sql.NVarChar(200), name)
        .input('cnicNo', sql.NVarChar(200), this.getOptionalText(body.cnicNo))
        .input('phoneNo', sql.NVarChar(200), this.getOptionalText(body.phoneNo))
        .input(
          'mobileNo',
          sql.NVarChar(200),
          this.getOptionalText(body.mobileNo),
        )
        .input(
          'address',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.address),
        )
        .input(
          'remarks',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.remarks),
        )
        .input('accountOB', sql.Decimal(18, 2), signedOpeningBalance)
        .input('accountCB', sql.Decimal(18, 2), signedOpeningBalance)
        .input(
          'countryId',
          sql.Int(),
          this.getOptionalNumber(body.countryId, 'country'),
        )
        .input(
          'pictureURL',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.pictureURL),
        )
        .input('inactive', sql.Bit(), body.accountInactive ?? false)
        .input('loginId', sql.Int(), loginId).query(`
          INSERT INTO dbo.Accounts (
            EnterpriseId,
            Category,
            Name,
            CNICNo,
            PhoneNo,
            MobileNo,
            Address,
            Remarks,
            AccountOB,
            AccountCB,
            CountryId,
            PictureURL,
            Inactive,
            LoginId,
            EntryTime,
            Deleted
          )
          OUTPUT INSERTED.Id AS accountId
          VALUES (
            @enterpriseId,
            3,
            @name,
            @cnicNo,
            @phoneNo,
            @mobileNo,
            @address,
            @remarks,
            @accountOB,
            @accountCB,
            @countryId,
            @pictureURL,
            @inactive,
            @loginId,
            GETDATE(),
            0
          )
        `);

      const accountId = accountResult.recordset[0].accountId;

      const employeeResult = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('accountId', sql.Int(), accountId)
        .input('employeeCategoryId', sql.Int(), employeeCategoryId)
        .input(
          'basicSalary',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.basicSalary, 'basic salary'),
        )
        .input(
          'joinDate',
          sql.DateTime(),
          body.joinDate ? new Date(body.joinDate) : null,
        )
        .input(
          'fuelAllowance',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.fuelAllowance, 'fuel allowance'),
        )
        .input(
          'mobileAllowance',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.mobileAllowance, 'mobile allowance'),
        )
        .input('dutyTimeIn', sql.VarChar(8), body.dutyTimeIn ?? null)
        .input('dutyTimeOut', sql.VarChar(8), body.dutyTimeOut ?? null)
        .input('inactive', sql.Bit(), body.employeeInactive ?? false)
        .input('loginId', sql.Int(), loginId).query(`
          INSERT INTO dbo.Employees (
            EnterpriseId,
            AccountId,
            EmployeeCategoryId,
            BasicSalary,
            JoinDate,
            FuelAllowance,
            MobileAllowance,
            DutyTimeIn,
            DutyTimeOut,
            InActive,
            AddedAt,
            AddedBy,
            Deleted
          )
          OUTPUT INSERTED.Id AS employeeId
          VALUES (
            @enterpriseId,
            @accountId,
            @employeeCategoryId,
            @basicSalary,
            @joinDate,
            @fuelAllowance,
            @mobileAllowance,
            @dutyTimeIn,
            @dutyTimeOut,
            @inactive,
            GETDATE(),
            @loginId,
            0
          )
        `);

      await transaction.commit();

      return {
        message: 'Employee created successfully',
        employeeId: employeeResult.recordset[0].employeeId,
        accountId,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async updateEmployee(params: UpdateEmployeeParams) {
    const { enterpriseId, loginId, employeeId, body } = params;

    const transaction = new sql.Transaction(this.databaseService.connection);

    await transaction.begin();

    try {
      const lookup = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('employeeId', sql.Int(), employeeId).query(`
          SELECT e.AccountId
          FROM dbo.Employees e
          INNER JOIN dbo.Accounts a
            ON a.EnterpriseId = e.EnterpriseId
            AND a.Id = e.AccountId
          WHERE e.EnterpriseId = @enterpriseId
            AND e.Id = @employeeId
            AND e.Deleted = 0
            AND a.Deleted = 0
        `);

      if (!lookup.recordset.length) {
        throw new NotFoundException('Employee not found');
      }

      const accountId = lookup.recordset[0].AccountId;

      if (body.employeeCategoryId !== undefined) {
        const categoryId = this.getOptionalNumber(
          body.employeeCategoryId,
          'employee category',
        );

        await this.validateEmployeeCategory(enterpriseId, categoryId);
      }

      const accountRequest = new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('accountId', sql.Int(), accountId)
        .input('loginId', sql.Int(), loginId);

      const accountSets: string[] = [];

      const addAccountField = (
        field: string,
        column: string,
        type: sql.ISqlType,
        value: unknown,
      ) => {
        const parameter = `account_${field}`;
        accountRequest.input(parameter, type, value);
        accountSets.push(`${column} = @${parameter}`);
      };

      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) throw new BadRequestException('Employee name is required');
        addAccountField('name', 'Name', sql.NVarChar(200), name);
      }

      if (body.cnicNo !== undefined)
        addAccountField(
          'cnic',
          'CNICNo',
          sql.NVarChar(200),
          this.getOptionalText(body.cnicNo),
        );

      if (body.phoneNo !== undefined)
        addAccountField(
          'phone',
          'PhoneNo',
          sql.NVarChar(200),
          this.getOptionalText(body.phoneNo),
        );

      if (body.mobileNo !== undefined)
        addAccountField(
          'mobile',
          'MobileNo',
          sql.NVarChar(200),
          this.getOptionalText(body.mobileNo),
        );

      if (body.address !== undefined)
        addAccountField(
          'address',
          'Address',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.address),
        );

      if (body.remarks !== undefined)
        addAccountField(
          'remarks',
          'Remarks',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.remarks),
        );

      if (body.countryId !== undefined)
        addAccountField(
          'country',
          'CountryId',
          sql.Int(),
          this.getOptionalNumber(body.countryId, 'country'),
        );

      if (body.pictureURL !== undefined)
        addAccountField(
          'picture',
          'PictureURL',
          sql.NVarChar(sql.MAX),
          this.getOptionalText(body.pictureURL),
        );

      if (body.accountInactive !== undefined)
        addAccountField('inactive', 'Inactive', sql.Bit(), body.accountInactive);

      if (body.accountOB !== undefined) {
        const amount = this.getOptionalNumber(
          body.accountOB,
          'opening balance',
        );
        const signedBalance = this.getSignedOpeningBalance(
          amount,
          body.balanceType,
        );

        accountRequest.input('newAccountOB', sql.Decimal(18, 2), signedBalance);
        accountSets.push(`
          AccountCB = ISNULL(AccountCB, 0)
            + (@newAccountOB - ISNULL(AccountOB, 0)),
          AccountOB = @newAccountOB
        `);
      }

      if (accountSets.length) {
        accountSets.push('ModifiedBy = @loginId', 'ModifiedTime = GETDATE()');

        await accountRequest.query(`
          UPDATE dbo.Accounts
          SET ${accountSets.join(', ')}
          WHERE EnterpriseId = @enterpriseId
            AND Id = @accountId
            AND Deleted = 0
        `);
      }

      const employeeRequest = new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('employeeId', sql.Int(), employeeId);

      const employeeSets: string[] = [];

      const addEmployeeField = (
        field: string,
        column: string,
        type: sql.ISqlType,
        value: unknown,
      ) => {
        employeeRequest.input(field, type, value);
        employeeSets.push(`${column} = @${field}`);
      };

      if (body.employeeCategoryId !== undefined)
        addEmployeeField(
          'employeeCategoryId',
          'EmployeeCategoryId',
          sql.Int(),
          this.getOptionalNumber(body.employeeCategoryId, 'employee category'),
        );

      if (body.basicSalary !== undefined)
        addEmployeeField(
          'basicSalary',
          'BasicSalary',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.basicSalary, 'basic salary'),
        );

      if (body.joinDate !== undefined)
        addEmployeeField(
          'joinDate',
          'JoinDate',
          sql.DateTime(),
          body.joinDate ? new Date(body.joinDate) : null,
        );

      if (body.fuelAllowance !== undefined)
        addEmployeeField(
          'fuelAllowance',
          'FuelAllowance',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.fuelAllowance, 'fuel allowance'),
        );

      if (body.mobileAllowance !== undefined)
        addEmployeeField(
          'mobileAllowance',
          'MobileAllowance',
          sql.Decimal(18, 2),
          this.getOptionalNumber(body.mobileAllowance, 'mobile allowance'),
        );

      if (body.dutyTimeIn !== undefined)
        addEmployeeField(
          'dutyTimeIn',
          'DutyTimeIn',
          sql.VarChar(8),
          body.dutyTimeIn || null,
        );

      if (body.dutyTimeOut !== undefined)
        addEmployeeField(
          'dutyTimeOut',
          'DutyTimeOut',
          sql.VarChar(8),
          body.dutyTimeOut || null,
        );

      if (body.employeeInactive !== undefined)
        addEmployeeField(
          'inactive',
          'InActive',
          sql.Bit(),
          body.employeeInactive,
        );

      if (employeeSets.length) {
        await employeeRequest.query(`
          UPDATE dbo.Employees
          SET ${employeeSets.join(', ')}
          WHERE EnterpriseId = @enterpriseId
            AND Id = @employeeId
            AND Deleted = 0
        `);
      }

      await transaction.commit();

      return { message: 'Employee updated successfully' };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async deleteEmployee(params: EmployeeIdParams) {
    const { enterpriseId, employeeId } = params;

    const transaction = new sql.Transaction(this.databaseService.connection);

    await transaction.begin();

    try {
      const result = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('employeeId', sql.Int(), employeeId).query(`
          SELECT AccountId
          FROM dbo.Employees
          WHERE EnterpriseId = @enterpriseId
            AND Id = @employeeId
            AND Deleted = 0
        `);

      if (!result.recordset.length) {
        throw new NotFoundException('Employee not found');
      }

      const accountId = result.recordset[0].AccountId;

      await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('employeeId', sql.Int(), employeeId).query(`
          UPDATE dbo.Employees
          SET Deleted = 1
          WHERE EnterpriseId = @enterpriseId
            AND Id = @employeeId
        `);

      await new sql.Request(transaction)
        .input('enterpriseId', sql.Int(), enterpriseId)
        .input('accountId', sql.Int(), accountId).query(`
          UPDATE dbo.Accounts
          SET Deleted = 1
          WHERE EnterpriseId = @enterpriseId
            AND Id = @accountId
        `);

      await transaction.commit();

      return { message: 'Employee deleted successfully' };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
