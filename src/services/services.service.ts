import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { GetServicesDto } from './dto/get-services.dto';
import { UpdateServiceDto } from './dto/update-service.dto';

interface CreateServiceParams {
  enterpriseId: number;
  loginId: number;
  body: CreateServiceDto;
}

interface GetServicesParams {
  enterpriseId: number;
  query: GetServicesDto;
}

interface UpdateServiceParams {
  enterpriseId: number;
  updatedBy: number;
  serviceId: number;
  body: UpdateServiceDto;
}

@Injectable()
export class ServicesService {
  constructor(private readonly databaseService: DatabaseService) {}

  // Get services with search, pagination and statistics.
  async getServices(params: GetServicesParams) {
    const { enterpriseId, query } = params;

    const page = query.page || 1;
    const limit = query.limit || 8;
    const offset = (page - 1) * limit;

    const filters: string[] = [
      's.EnterpriseId = @enterpriseId',
      's.Deleted = 0',
    ];

    if (query.search?.trim()) {
      filters.push(`
        (
          s.Name LIKE @search
          OR ISNULL(s.Description, '') LIKE @search
        )
      `);
    }

    const whereClause = filters.join(' AND ');
    const search = query.search?.trim() ? `%${query.search.trim()}%` : null;

    // Fetch paginated services.
    const servicesRequest = this.databaseService.connection.request();

    servicesRequest.input('enterpriseId', sql.Int, enterpriseId);
    servicesRequest.input('offset', sql.Int, offset);
    servicesRequest.input('limit', sql.Int, limit);

    if (search) {
      servicesRequest.input('search', sql.NVarChar(1002), search);
    }

    const servicesResult = await servicesRequest.query(`
      SELECT
        s.Id AS id,
        s.Name AS name,
        s.Description AS description,
        ISNULL(s.Price, 0) AS price,
        ISNULL(s.DurationMinutes, 0) AS durationMinutes,
        ISNULL(s.InActive, 0) AS inActive,
        s.AddedAt AS addedAt,
        s.UpdatedAt AS updatedAt,

        (
          SELECT COUNT(*)
          FROM dbo.ServiceProducts sp
          WHERE sp.ServiceId = s.Id
            AND sp.EnterpriseId = s.EnterpriseId
            AND sp.Deleted = 0
        ) AS productsCount

      FROM dbo.Services s
      WHERE ${whereClause}
      ORDER BY s.Id DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY
    `);

    // Count services matching the current search.
    const countRequest = this.databaseService.connection.request();

    countRequest.input('enterpriseId', sql.Int, enterpriseId);

    if (search) {
      countRequest.input('search', sql.NVarChar(1002), search);
    }

    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS total
      FROM dbo.Services s
      WHERE ${whereClause}
    `);

    // Calculate statistics across all active enterprise services.
    const statsResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId).query(`
        SELECT
          COUNT(*) AS totalServices,

          SUM(
            CASE
              WHEN ISNULL(InActive, 0) = 0
              THEN 1 ELSE 0
            END
          ) AS activeServices,

          SUM(
            CASE
              WHEN ISNULL(InActive, 0) = 1
              THEN 1 ELSE 0
            END
          ) AS inactiveServices

        FROM dbo.Services
        WHERE EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    const total = Number(countResult.recordset[0]?.total || 0);
    const stats = statsResult.recordset[0] || {};

    return {
      data: servicesResult.recordset,

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },

      stats: {
        totalServices: Number(stats.totalServices || 0),
        activeServices: Number(stats.activeServices || 0),
        inactiveServices: Number(stats.inactiveServices || 0),
      },
    };
  }

  // Create a new service with its product requirements.
  async createService(params: CreateServiceParams) {
    const { enterpriseId, loginId, body } = params;

    const name = body.name?.trim();

    if (!name) {
      throw new BadRequestException('Service name is required');
    }

    if (name.length > 500) {
      throw new BadRequestException(
        'Service name cannot exceed 500 characters',
      );
    }

    const products = body.products ?? [];

    // Prevent duplicate products in the same service configuration.
    const productIds = products.map((product) => product.productId);

    if (new Set(productIds).size !== productIds.length) {
      throw new BadRequestException(
        'A product cannot be added more than once to a service',
      );
    }

    const transaction = new sql.Transaction(this.databaseService.connection);

    let transactionStarted = false;

    try {
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      transactionStarted = true;

      // Check whether the service name already exists.
      const existingServiceRequest = transaction.request();

      existingServiceRequest.input('enterpriseId', sql.Int, enterpriseId);

      existingServiceRequest.input('name', sql.NVarChar(500), name);

      const existingServiceResult = await existingServiceRequest.query(`
          SELECT Id
          FROM dbo.Services
          WHERE EnterpriseId = @enterpriseId
            AND Name = @name
        `);

      if (existingServiceResult.recordset.length) {
        throw new BadRequestException(
          'A service with this name already exists',
        );
      }

      // Validate that all selected products are eligible.
      if (productIds.length) {
        const productRequest = transaction.request();

        productRequest.input('enterpriseId', sql.Int, enterpriseId);

        const productParameters = productIds.map((productId, index) => {
          const parameterName = `productId${index}`;

          productRequest.input(parameterName, sql.Int, productId);

          return `@${parameterName}`;
        });

        const productResult = await productRequest.query(`
          SELECT Id
          FROM dbo.Products
          WHERE EnterpriseId = @enterpriseId
            AND Deleted = 0
            AND ISNULL(IsServiceProduct, 0) = 1
            AND Id IN (${productParameters.join(', ')})
        `);

        if (productResult.recordset.length !== productIds.length) {
          throw new BadRequestException(
            'One or more selected products are invalid or are not service products',
          );
        }
      }

      // Insert the service.
      const serviceRequest = transaction.request();

      serviceRequest
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('name', sql.NVarChar(500), name)
        .input('description', sql.NVarChar(sql.MAX), body.description ?? null)
        .input('price', sql.Decimal(10, 2), body.price ?? null)
        .input('durationMinutes', sql.Int, body.durationMinutes ?? null)
        .input('inActive', sql.Bit, body.inActive ?? false)
        .input('loginId', sql.Int, loginId);

      const serviceResult = await serviceRequest.query(`
        INSERT INTO dbo.Services (
          EnterpriseId,
          Name,
          Description,
          Price,
          DurationMinutes,
          InActive,
          AddedAt,
          AddedBy,
          Deleted
        )
        OUTPUT INSERTED.Id AS id
        VALUES (
          @enterpriseId,
          @name,
          @description,
          @price,
          @durationMinutes,
          @inActive,
          GETDATE(),
          @loginId,
          0
        )
      `);

      const serviceId = serviceResult.recordset[0].id;

      // Insert the service's product requirements.
      for (const product of products) {
        const productInsertRequest = transaction.request();

        productInsertRequest
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('serviceId', sql.Int, serviceId)
          .input('productId', sql.Int, product.productId)
          .input('qtyRequired', sql.Float, product.qtyRequired ?? null)
          .input(
            'usesPerUnitOverride',
            sql.Int,
            product.usesPerUnitOverride ?? null,
          )
          .input('loginId', sql.Int, loginId);

        await productInsertRequest.query(`
          INSERT INTO dbo.ServiceProducts (
            EnterpriseId,
            ServiceId,
            ProductId,
            QtyRequired,
            UsesPerUnitOverride,
            AddedAt,
            AddedBy,
            Deleted
          )
          VALUES (
            @enterpriseId,
            @serviceId,
            @productId,
            @qtyRequired,
            @usesPerUnitOverride,
            GETDATE(),
            @loginId,
            0
          )
        `);
      }

      await transaction.commit();
      transactionStarted = false;

      return {
        message: 'Service created successfully',
        serviceId,
      };
    } catch (error) {
      if (transactionStarted) {
        try {
          await transaction.rollback();
        } catch {
          // Preserve the original error if rollback also fails.
        }
      }

      throw error;
    }
  }

  // Update an existing service and its product requirements.
  async updateService(params: UpdateServiceParams) {
    const { enterpriseId, updatedBy, serviceId, body } = params;

    if (!Number.isSafeInteger(serviceId) || serviceId <= 0) {
      throw new BadRequestException('Invalid service ID');
    }

    const transaction = new sql.Transaction(this.databaseService.connection);

    let transactionStarted = false;

    try {
      await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      transactionStarted = true;

      // Fetch the existing service within the authenticated enterprise.
      const existingRequest = transaction.request();

      existingRequest
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('serviceId', sql.Int, serviceId);

      const existingResult = await existingRequest.query(`
        SELECT
          Id,
          Name,
          Description,
          Price,
          DurationMinutes,
          InActive
        FROM dbo.Services
        WHERE Id = @serviceId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

      if (!existingResult.recordset.length) {
        throw new NotFoundException('Service not found');
      }

      const existing = existingResult.recordset[0];

      // Merge supplied values with existing values.
      const name = body.name !== undefined ? body.name.trim() : existing.Name;

      const description =
        body.description !== undefined
          ? body.description
          : existing.Description;

      const price = body.price !== undefined ? body.price : existing.Price;

      const durationMinutes =
        body.durationMinutes !== undefined
          ? body.durationMinutes
          : existing.DurationMinutes;

      const inActive =
        body.inActive !== undefined
          ? body.inActive
          : Boolean(existing.InActive);

      // Validate the resulting service name.
      if (!name) {
        throw new BadRequestException('Service name is required');
      }

      if (name.length > 500) {
        throw new BadRequestException(
          'Service name cannot exceed 500 characters',
        );
      }

      // Check service name uniqueness within this enterprise.
      const duplicateRequest = transaction.request();

      duplicateRequest
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('serviceId', sql.Int, serviceId)
        .input('name', sql.NVarChar(500), name);

      const duplicateResult = await duplicateRequest.query(`
        SELECT Id
        FROM dbo.Services
        WHERE EnterpriseId = @enterpriseId
          AND Name = @name
          AND Id <> @serviceId
      `);

      if (duplicateResult.recordset.length) {
        throw new BadRequestException(
          'A service with this name already exists',
        );
      }

      // If products are supplied, validate and synchronize them.
      if (body.products !== undefined) {
        const products = body.products;

        const productIds = products.map((product) => product.productId);

        // Prevent duplicate products.
        if (new Set(productIds).size !== productIds.length) {
          throw new BadRequestException(
            'A product cannot be added more than once to a service',
          );
        }

        // Validate selected products.
        if (productIds.length) {
          const productRequest = transaction.request();

          productRequest.input('enterpriseId', sql.Int, enterpriseId);

          const productParameters = productIds.map((productId, index) => {
            const parameterName = `productId${index}`;

            productRequest.input(parameterName, sql.Int, productId);

            return `@${parameterName}`;
          });

          const productResult = await productRequest.query(`
            SELECT Id
            FROM dbo.Products
            WHERE EnterpriseId = @enterpriseId
              AND Deleted = 0
              AND ISNULL(IsServiceProduct, 0) = 1
              AND Id IN (${productParameters.join(', ')})
          `);

          if (productResult.recordset.length !== productIds.length) {
            throw new BadRequestException(
              'One or more selected products are invalid or are not service products',
            );
          }
        }
        // Permanently delete existing product requirements.
        const deleteRequest = transaction.request();

        deleteRequest
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('serviceId', sql.Int, serviceId);

        await deleteRequest.query(`
  DELETE FROM dbo.ServiceProducts
  WHERE ServiceId = @serviceId
    AND EnterpriseId = @enterpriseId
`);

        // Insert the new product requirements.
        for (const product of products) {
          const insertRequest = transaction.request();

          insertRequest
            .input('enterpriseId', sql.Int, enterpriseId)
            .input('serviceId', sql.Int, serviceId)
            .input('productId', sql.Int, product.productId)
            .input('qtyRequired', sql.Float, product.qtyRequired ?? 0)
            .input(
              'usesPerUnitOverride',
              sql.Int,
              product.usesPerUnitOverride ?? 0,
            )
            .input('updatedBy', sql.Int, updatedBy);

          await insertRequest.query(`
            INSERT INTO dbo.ServiceProducts (
              EnterpriseId,
              ServiceId,
              ProductId,
              QtyRequired,
              UsesPerUnitOverride,
              AddedAt,
              AddedBy,
              Deleted
            )
            VALUES (
              @enterpriseId,
              @serviceId,
              @productId,
              @qtyRequired,
              @usesPerUnitOverride,
              GETDATE(),
              @updatedBy,
              0
            )
          `);
        }
      }

      // Update service information.
      const updateRequest = transaction.request();

      updateRequest
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('serviceId', sql.Int, serviceId)
        .input('name', sql.NVarChar(500), name)
        .input('description', sql.NVarChar(sql.MAX), description ?? " ")
        .input('price', sql.Decimal(10, 2), price ?? 0)
        .input('durationMinutes', sql.Int, durationMinutes ?? 0)
        .input('inActive', sql.Bit, inActive)
        .input('updatedBy', sql.Int, updatedBy);

      await updateRequest.query(`
        UPDATE dbo.Services
        SET
          Name = @name,
          Description = @description,
          Price = @price,
          DurationMinutes = @durationMinutes,
          InActive = @inActive,
          UpdatedAt = GETDATE(),
          UpdatedBy = @updatedBy
        WHERE Id = @serviceId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

      await transaction.commit();
      transactionStarted = false;

      return {
        message: 'Service updated successfully',
        serviceId,
      };
    } catch (error) {
      if (transactionStarted) {
        try {
          await transaction.rollback();
        } catch {
          // Preserve the original error if rollback also fails.
        }
      }

      throw error;
    }
  }

  // Get one service with its associated products.
  async getServiceById(params: { enterpriseId: number; serviceId: number }) {
    const { enterpriseId, serviceId } = params;

    if (!Number.isSafeInteger(serviceId) || serviceId <= 0) {
      throw new BadRequestException('Invalid service ID');
    }

    const request = this.databaseService.connection.request();

    request
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('serviceId', sql.Int, serviceId);

    // Fetch service information.
    const serviceResult = await request.query(`
      SELECT
        Id AS id,
        Name AS name,
        Description AS description,
        Price AS price,
        DurationMinutes AS durationMinutes,
        ISNULL(InActive, 0) AS inActive,
        AddedAt AS addedAt,
        UpdatedAt AS updatedAt
      FROM dbo.Services
      WHERE Id = @serviceId
        AND EnterpriseId = @enterpriseId
        AND Deleted = 0
    `);

    if (!serviceResult.recordset.length) {
      throw new NotFoundException('Service not found');
    }

    // Fetch associated products.
    const productsRequest = this.databaseService.connection.request();

    productsRequest
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('serviceId', sql.Int, serviceId);

    const productsResult = await productsRequest.query(`
      SELECT
        sp.ProductId AS productId,
        sp.QtyRequired AS qtyRequired,
        sp.UsesPerUnitOverride AS usesPerUnitOverride,
        p.Name AS productName,
        p.UsesPerUnit AS usesPerUnit
      FROM dbo.ServiceProducts sp
      INNER JOIN dbo.Products p
        ON p.Id = sp.ProductId
        AND p.EnterpriseId = sp.EnterpriseId
        AND p.Deleted = 0
      WHERE sp.ServiceId = @serviceId
        AND sp.EnterpriseId = @enterpriseId
        AND sp.Deleted = 0
      ORDER BY sp.Id ASC
    `);

    return {
      ...serviceResult.recordset[0],
      products: productsResult.recordset,
    };
  }
}
