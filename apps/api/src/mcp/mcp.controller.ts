import { Controller, Delete, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { McpAuthGuard, type McpRequest } from './mcp-auth.guard';
import { McpToolsService } from './mcp-tools.service';

function methodNotAllowed(res: Response): void {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
}

// @Public() only skips the cookie guard; McpAuthGuard is what protects this.
@Controller('mcp')
@Public()
@UseGuards(McpAuthGuard)
export class McpController {
  constructor(private readonly tools: McpToolsService) {}

  @Post()
  async handle(@Req() req: McpRequest, @Res() res: Response): Promise<void> {
    // Stateless: nothing survives the request, so any API instance can answer.
    const server = this.tools.buildServer(req.mcpPrincipal);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  // No server-initiated stream and no sessions to end.
  @Get()
  stream(@Res() res: Response): void {
    methodNotAllowed(res);
  }

  @Delete()
  endSession(@Res() res: Response): void {
    methodNotAllowed(res);
  }
}
