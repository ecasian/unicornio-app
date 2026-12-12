import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CatalogoService } from './catalogo.service.js';
import { CreateSaborDto } from './dto/create-sabor.dto.js';
import { SaborResponseDto } from './dto/sabor-response.dto.js';
import { UpdateSaborDto } from './dto/update-sabor.dto.js';

class ListSaboresQuery {
  @IsOptional()
  @IsIn(['true', 'false'])
  activo?: 'true' | 'false';
}

@ApiTags('sabores')
@ApiBadRequestResponse({ description: 'Datos inválidos' })
@Controller('sabores')
export class SaboresController {
  constructor(private readonly catalogo: CatalogoService) {}

  @Get()
  @ApiOperation({ summary: 'Listar sabores activos e inactivos' })
  @ApiQuery({ name: 'activo', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({ type: SaborResponseDto, isArray: true })
  list(@Query() query: ListSaboresQuery) {
    return this.catalogo.listSabores(query.activo === undefined ? undefined : query.activo === 'true');
  }

  @Get(':id')
  @ApiOkResponse({ type: SaborResponseDto })
  @ApiNotFoundResponse({ description: 'Sabor no encontrado' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.catalogo.getSabor(id);
  }

  @Post()
  @ApiCreatedResponse({ type: SaborResponseDto })
  create(@Body() data: CreateSaborDto) {
    return this.catalogo.createSabor(data);
  }

  @Patch(':id')
  @ApiOkResponse({ type: SaborResponseDto })
  @ApiNotFoundResponse({ description: 'Sabor no encontrado' })
  update(@Param('id', ParseIntPipe) id: number, @Body() data: UpdateSaborDto) {
    return this.catalogo.updateSabor(id, data);
  }

}
