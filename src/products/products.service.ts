import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';
import { CreateProductDto } from './dto/create-product.dto';
import { GetProductsDto } from './dto/get-products.dto';
import { UpdateProductDto } from './dto/update-product.dto';

interface CreateProductParams {
  enterpriseId: number;
  loginId: number;
  body: CreateProductDto;
}

interface GetProductsParams {
  enterpriseId: number;
  query: GetProductsDto;
}

interface UpdateProductParams {
  enterpriseId: number;
  updatedBy: number;
  productId: number;
  body: UpdateProductDto;
}

@Injectable()
export class ProductsService {
  constructor(private readonly databaseService: DatabaseService) {}

  // Get product categories for the authenticated enterprise.
  async getCategories(enterpriseId: number) {
    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId).query(`
        SELECT
          Id AS id,
          Name AS name
        FROM dbo.ProductCategories
        WHERE EnterpriseId = @enterpriseId
          AND Deleted = 0
        ORDER BY Name ASC
      `);

    return result.recordset;
  }

  // Get products with search, filters, pagination and statistics.
  async getProducts(params: GetProductsParams) {
    const { enterpriseId, query } = params;

    const page = query.page || 1;
    const limit = query.limit || 8;
    const offset = (page - 1) * limit;

    const filters: string[] = [
      'p.EnterpriseId = @enterpriseId',
      'p.Deleted = 0',
    ];

    const request = this.databaseService.connection.request();

    request.input('enterpriseId', sql.Int, enterpriseId);

    if (query.search?.trim()) {
      filters.push(`
        (
          p.Name LIKE @search
          OR ISNULL(p.SKU, '') LIKE @search
          OR ISNULL(pc.Name, '') LIKE @search
        )
      `);

      request.input('search', sql.NVarChar(1002), `%${query.search.trim()}%`);
    }

    if (query.categoryId) {
      filters.push('p.CategoryId = @categoryId');
      request.input('categoryId', sql.Int, query.categoryId);
    }

    if (query.type === 'regular') {
      filters.push('ISNULL(p.IsServiceProduct, 0) = 0');
    } else if (query.type === 'service') {
      filters.push('ISNULL(p.IsServiceProduct, 0) = 1');
    }

    const whereClause = filters.join(' AND ');

    // Fetch paginated products.
    const productsRequest = this.databaseService.connection.request();

    productsRequest.input('enterpriseId', sql.Int, enterpriseId);
    productsRequest.input('offset', sql.Int, offset);
    productsRequest.input('limit', sql.Int, limit);

    if (query.search?.trim()) {
      productsRequest.input(
        'search',
        sql.NVarChar(1002),
        `%${query.search.trim()}%`,
      );
    }

    if (query.categoryId) {
      productsRequest.input('categoryId', sql.Int, query.categoryId);
    }

    const productsResult = await productsRequest.query(`
      SELECT
        p.Id AS id,
        p.Name AS name,
        p.CategoryId AS categoryId,
        pc.Name AS categoryName,
        p.SKU AS sku,
        p.Unit AS unit,
        ISNULL(p.IsServiceProduct, 0) AS isServiceProduct,
        p.UsesPerUnit AS usesPerUnit,
        ISNULL(p.MinStock, 0) AS minStock,
        ISNULL(p.CurrentStock, 0) AS currentStock,
        ISNULL(p.SalesPrice, 0) AS salesPrice,
        ISNULL(p.lastPurchasePrice, 0) AS lastPurchasePrice,
        p.AddedAt AS addedAt,
        p.UpdatedAt AS updatedAt
      FROM dbo.Products p
      LEFT JOIN dbo.ProductCategories pc
        ON pc.Id = p.CategoryId
        AND pc.EnterpriseId = p.EnterpriseId
        AND pc.Deleted = 0
      WHERE ${whereClause}
      ORDER BY p.Id DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY
    `);

    // Count products matching the current filters.
    const countRequest = this.databaseService.connection.request();

    countRequest.input('enterpriseId', sql.Int, enterpriseId);

    if (query.search?.trim()) {
      countRequest.input(
        'search',
        sql.NVarChar(1002),
        `%${query.search.trim()}%`,
      );
    }

    if (query.categoryId) {
      countRequest.input('categoryId', sql.Int, query.categoryId);
    }

    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS total
      FROM dbo.Products p
      LEFT JOIN dbo.ProductCategories pc
        ON pc.Id = p.CategoryId
        AND pc.EnterpriseId = p.EnterpriseId
        AND pc.Deleted = 0
      WHERE ${whereClause}
    `);

    // Calculate statistics across ALL active enterprise products.
    // These are intentionally independent of search and filters.
    const statsResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId).query(`
        SELECT
          COUNT(*) AS totalProducts,

          SUM(
            CASE
              WHEN ISNULL(CurrentStock, 0) > 0
                AND ISNULL(CurrentStock, 0) <= ISNULL(MinStock, 0)
              THEN 1 ELSE 0
            END
          ) AS lowStockProducts,

          SUM(
            CASE
              WHEN ISNULL(CurrentStock, 0) <= 0
              THEN 1 ELSE 0
            END
          ) AS outOfStockProducts,

          SUM(
            CASE
              WHEN ISNULL(IsServiceProduct, 0) = 1
              THEN 1 ELSE 0
            END
          ) AS serviceProducts

        FROM dbo.Products
        WHERE EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    const total = Number(countResult.recordset[0]?.total || 0);
    const stats = statsResult.recordset[0] || {};

    return {
      data: productsResult.recordset,

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },

      stats: {
        totalProducts: Number(stats.totalProducts || 0),
        lowStockProducts: Number(stats.lowStockProducts || 0),
        outOfStockProducts: Number(stats.outOfStockProducts || 0),
        serviceProducts: Number(stats.serviceProducts || 0),
      },
    };
  }

  // Create a new product.
  async createProduct(params: CreateProductParams) {
    const { enterpriseId, loginId, body } = params;

    const name = body.name?.trim();

    if (!name) {
      throw new BadRequestException('Product name is required');
    }

    if (name.length > 500) {
      throw new BadRequestException(
        'Product name cannot exceed 500 characters',
      );
    }

    const categoryId = Number(body.categoryId);

    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      throw new BadRequestException('A valid category is required');
    }

    const categoryResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('categoryId', sql.Int, categoryId).query(`
        SELECT Id
        FROM dbo.ProductCategories
        WHERE Id = @categoryId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    if (!categoryResult.recordset.length) {
      throw new BadRequestException('Invalid product category');
    }

    const sku = body.sku?.trim() || null;

    if (sku && sku.length > 500) {
      throw new BadRequestException('SKU cannot exceed 500 characters');
    }

    if (sku) {
      const skuResult = await this.databaseService.connection
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('sku', sql.NVarChar(500), sku).query(`
          SELECT Id
          FROM dbo.Products
          WHERE EnterpriseId = @enterpriseId
            AND SKU = @sku
            AND Deleted = 0
        `);

      if (skuResult.recordset.length) {
        throw new BadRequestException(
          'This SKU already exists in your enterprise',
        );
      }
    }

    const isServiceProduct = body.isServiceProduct ?? false;

    if (
      isServiceProduct &&
      (!Number.isInteger(body.usesPerUnit) || body.usesPerUnit! < 1)
    ) {
      throw new BadRequestException(
        'Uses per unit must be at least 1 for service products',
      );
    }

    const usesPerUnit = isServiceProduct ? body.usesPerUnit! : null;

    const unit = body.unit?.trim() || null;
    const minStock = body.minStock ?? 0;
    const salesPrice = body.salesPrice ?? 0;

    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('name', sql.NVarChar(500), name)
      .input('categoryId', sql.Int, categoryId)
      .input('sku', sql.NVarChar(500), sku)
      .input('unit', sql.NVarChar(500), unit)
      .input('isServiceProduct', sql.Bit, isServiceProduct)
      .input('usesPerUnit', sql.Int, usesPerUnit)
      .input('minStock', sql.Int, minStock)
      .input('salesPrice', sql.Decimal(10, 2), salesPrice)
      .input('loginId', sql.Int, loginId).query(`
        INSERT INTO dbo.Products (
          EnterpriseId,
          Name,
          CategoryId,
          SKU,
          Unit,
          IsServiceProduct,
          UsesPerUnit,
          MinStock,
          CurrentStock,
          SalesPrice,
          lastPurchasePrice,
          AddedAt,
          AddedBy,
          Deleted
        )
        OUTPUT INSERTED.Id AS id
        VALUES (
          @enterpriseId,
          @name,
          @categoryId,
          @sku,
          @unit,
          @isServiceProduct,
          @usesPerUnit,
          @minStock,
          0,
          @salesPrice,
          0,
          GETDATE(),
          @loginId,
          0
        )
      `);

    return {
      message: 'Product created successfully',
      productId: result.recordset[0].id,
    };
  }

  // Update an existing product.
  async updateProduct(params: UpdateProductParams) {
    const { enterpriseId, updatedBy, productId, body } = params;

    if (!Number.isSafeInteger(productId) || productId <= 0) {
      throw new BadRequestException('Invalid product ID');
    }

    // Fetch the existing product within the authenticated enterprise.
    const existingResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('productId', sql.Int, productId).query(`
        SELECT
          Id,
          Name,
          CategoryId,
          SKU,
          Unit,
          IsServiceProduct,
          UsesPerUnit,
          MinStock,
          SalesPrice
        FROM dbo.Products
        WHERE Id = @productId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    if (!existingResult.recordset.length) {
      throw new NotFoundException('Product not found');
    }

    const existing = existingResult.recordset[0];

    // Merge supplied values with existing values.
    const name = body.name !== undefined ? body.name.trim() : existing.Name;

    const categoryId =
      body.categoryId !== undefined ? body.categoryId : existing.CategoryId;

    const sku =
      body.sku !== undefined ? body.sku?.trim() || null : existing.SKU;

    const unit =
      body.unit !== undefined ? body.unit?.trim() || null : existing.Unit;

    const isServiceProduct =
      body.isServiceProduct !== undefined
        ? body.isServiceProduct
        : Boolean(existing.IsServiceProduct);

    const usesPerUnit =
      body.usesPerUnit !== undefined ? body.usesPerUnit : existing.UsesPerUnit;

    const minStock =
      body.minStock !== undefined ? body.minStock : (existing.MinStock ?? 0);

    const salesPrice =
      body.salesPrice !== undefined
        ? body.salesPrice
        : (existing.SalesPrice ?? 0);

    // Validate resulting product name.
    if (!name) {
      throw new BadRequestException('Product name is required');
    }

    if (name.length > 500) {
      throw new BadRequestException(
        'Product name cannot exceed 500 characters',
      );
    }

    // Validate resulting category.
    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      throw new BadRequestException('A valid category is required');
    }

    const categoryResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('categoryId', sql.Int, categoryId).query(`
        SELECT Id
        FROM dbo.ProductCategories
        WHERE Id = @categoryId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    if (!categoryResult.recordset.length) {
      throw new BadRequestException('Invalid product category');
    }

    // Validate SKU uniqueness within this enterprise.
    if (sku) {
      if (sku.length > 500) {
        throw new BadRequestException('SKU cannot exceed 500 characters');
      }

      const skuResult = await this.databaseService.connection
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('productId', sql.Int, productId)
        .input('sku', sql.NVarChar(500), sku).query(`
          SELECT Id
          FROM dbo.Products
          WHERE EnterpriseId = @enterpriseId
            AND SKU = @sku
            AND Id <> @productId
            AND Deleted = 0
        `);

      if (skuResult.recordset.length) {
        throw new BadRequestException(
          'This SKU already exists in your enterprise',
        );
      }
    }

    // Service products must have at least one use per unit.
    if (
      isServiceProduct &&
      (!Number.isInteger(usesPerUnit) || usesPerUnit < 1)
    ) {
      throw new BadRequestException(
        'Uses per unit must be at least 1 for service products',
      );
    }

    // Regular products do not use this setting.
    const finalUsesPerUnit = isServiceProduct ? usesPerUnit : null;

    await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('productId', sql.Int, productId)
      .input('name', sql.NVarChar(500), name)
      .input('categoryId', sql.Int, categoryId)
      .input('sku', sql.NVarChar(500), sku)
      .input('unit', sql.NVarChar(500), unit)
      .input('isServiceProduct', sql.Bit, isServiceProduct)
      .input('usesPerUnit', sql.Int, finalUsesPerUnit)
      .input('minStock', sql.Int, minStock)
      .input('salesPrice', sql.Decimal(10, 2), salesPrice)
      .input('updatedBy', sql.Int, updatedBy).query(`
        UPDATE dbo.Products
        SET
          Name = @name,
          CategoryId = @categoryId,
          SKU = @sku,
          Unit = @unit,
          IsServiceProduct = @isServiceProduct,
          UsesPerUnit = @usesPerUnit,
          MinStock = @minStock,
          SalesPrice = @salesPrice,
          UpdatedAt = GETDATE(),
          UpdatedBy = @updatedBy
        WHERE Id = @productId
          AND EnterpriseId = @enterpriseId
          AND Deleted = 0
      `);

    return {
      message: 'Product updated successfully',
      productId,
    };
  }
}
